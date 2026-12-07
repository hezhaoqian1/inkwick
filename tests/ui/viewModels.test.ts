import { describe, expect, it, vi } from 'vitest';
import { ELEMENT_META, FUSION_META, SECTS, WICKS_BY_ID } from '../../src/data';
import {
  MIN_DECK_SIZE_FOR_GLAZE_SHATTER,
  NIGHT1_TUTORIAL_OPENING_CARD_IDS,
  createInitialDeck,
  evaluateHand,
  scoreHand,
  type WickDefinition,
} from '../../src/sim/cards';
import { DEFAULT_FORMATION_CONFIG } from '../../src/sim/combat/formation';
import type { Card, Rng, ScoreBreakdown, WalkerId, WickState } from '../../src/sim/contracts';
import { InkwickCombatOverlay } from '../../src/ui';
import { HandUI } from '../../src/ui/HandUI';
import { HudUI } from '../../src/ui/HudUI';
import { ScoreAnimationUI } from '../../src/ui/ScoreAnimationUI';
import { ScoringSandbox } from '../../src/ui/ScoringSandbox';
import { WickBarUI, formatWickOrderTip, getWickPhaseLabels } from '../../src/ui/WickBarUI';
import {
  FLOATING_SCORE_DURATION_MS,
  buildSortedHandView,
  computeBuildNearReadyCue,
  computeBuildReadyHandCue,
  computeStarterReadyHandCue,
  computeFloatingScoreTier,
  computeHandFormationPreview,
  computeHandPreview,
  computeNight1TutorialGuidance,
  computeScoreAnimationPlan,
  computeSectResonanceView,
  deriveBuildTargetDetails,
  deriveBuildTargetProfile,
  deriveWickPreviewStates,
  doesSpellUseAoeRadius,
  findBetterHandOpportunity,
  formatCombatCardTooltip,
  formatNightTimer,
  formatScoreStepBadge,
  formatScoreStepLabel,
  getBossNightLabel,
  getInterestPreview,
  matchesAnyPreferredRule,
  resolveCastBurstVisualSpec,
  shouldTuckHandIdle,
  type PreferredSectRule,
} from '../../src/ui/viewModels';
import { mountCardsPreviewStage, shouldToggleDevBarKey } from '../../src/ui/PreviewStage';
import {
  UI_STYLE_ELEMENT_ID,
  injectInkwickStyles,
  renderCastBurstEmblemSvg,
  renderElementSvg,
} from '../../src/ui/styles';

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

    // Left-to-right wick ordering test: 守财灯(+15 mult at 150 ink) BEFORE 断弦(×3.0) > 断弦 BEFORE 守财灯
    const twoCardHand: Card[] = [
      { id: 'p1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'p2', element: 'ember', rank: 6, seal: 'none' },
    ];
    const addBeforeMul = computeHandPreview(twoCardHand, [0, 1], {
      inkDrops: 150, // +15 mult from 守财灯 (per 10 ink, cap +18)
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
    // ((2 + 15) * 3) * 1.1 = 56.1 vs ((2 * 3) + 15) * 1.1 = 23.1
    expect(addBeforeMul.estimatedMult).toBe(56.1);
    expect(mulBeforeAdd.estimatedMult).toBe(23.1);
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

    // 1张散牌带余烬：反乱按收口后 1–2 张单甩散牌不吃余烬倍率，仍触保底 1×；
    // 换用守财灯（80墨 +5倍 -> 6 × 0.3 = 1.8）才不触保底
    const singleEmberMash = computeHandPreview(highCards, [0], {
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    })!;
    expect(singleEmberMash.handPowerMult).toBe(0.3);
    expect(singleEmberMash.isHandPowerFloored).toBe(true);

    const singleUnfloored = computeHandPreview(highCards, [0], {
      wicks: [{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }],
      inkDrops: 80,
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

    // ① 10 张手牌打出 1 张烬牌，留手 9 张霜牌受玄冰魄单次上限护栏限制为 6 次 ×1.25（防高扩手指数爆炸）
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
    ).toHaveLength(6);

    const tenCardWithEffectiveCap = computeHandPreview(tenCardHand, [0], {
      effectiveMaxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(
      tenCardWithEffectiveCap.scoringResult.steps.filter((s) => s.sourceId === 'wick_eternal_rime'),
    ).toHaveLength(6);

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
      '.iw-hand-cards.is-idle-tucked {\n  transform: translateY(8px) scale(0.86);\n}',
    );
    expect(injectedCss).toContain(
      '.iw-hand-stage:not(:hover) .iw-hand-cards.is-idle-tucked:not(:hover) .iw-card:not(:hover):not(.is-selected) {',
    );
    expect(injectedCss).toContain('.iw-score-stage.is-above-hand {\n  top: auto;\n  bottom: 256px;');
    expect(injectedCss).toContain('.iw-cast-btn-sub {\n  font-size: 9.5px;');
    expect(injectedCss).toContain('white-space: nowrap;');
    expect(injectedCss).toContain(
      '#ui-root:has(.iw-onboarding-slip.is-shop.is-visible:not(.is-shop-docked)) .iw-shop-scroll {\n  padding-bottom: 84px;\n}',
    );
    expect(injectedCss).not.toMatch(/\d+(vw|vh)\b/i);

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
      wicks: [{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }],
      inkDrops: 80,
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

      // 切夜市时立即完成第 1 夜战后经济结算（115 墨 -> 利息 +4 = 119 墨，与实机 CombatSim.completeNight 一致），
      // 再次来回切页不重复结算；点击继续出战进入第 2 夜余额保持 119 墨不再二次结算
      stage.setMode('shop');
      expect(stage.getMode()).toBe('shop');
      const shopTopbar = stageRoot.findByClass('iw-shop-topbar')!;
      expect(shopTopbar.findByClass('iw-ink-balance')!.allText()).toContain('119 墨滴');
      stage.setMode('combat');
      stage.setMode('shop');
      expect(stageRoot.findByClass('iw-shop-topbar')!.findByClass('iw-ink-balance')!.allText()).toContain('119 墨滴');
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
      expect(fill1.style.transform).toBe('scaleX(0.25)');

      // 60Hz 充能推进至 72% 再充满为 2 层 -> 节点引用严格不变，进度条原地更新并隐藏
      overlay.update({
        hud: { ...baseHud, dashCharges: 1, dashRefillProgress: 0.72 },
        hand: baseHand,
        wickBar: { wicks: [] },
      });
      const pipsMid = overlayRoot.findAllByClass('iw-dash-pip');
      expect(pipsMid[0]).toBe(pipsBefore[0]);
      expect(pipsMid[1]).toBe(pipsBefore[1]);
      expect(fill1.style.transform).toBe('scaleX(0.72)');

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

      // 2 张雷散牌（不扣链）+ 惊蛰铃 -> 仍正确显示雷+1跳（不被 aoeRadiusMult < 1 的分支吞掉）；
      // 单张雷散牌无灯芯 -> 显示单甩减链「雷-1跳」(.is-nerf)，且不误显范围
      auditHand.clearSelection();
      auditWin.dispatchKey('5');
      auditWin.dispatchKey('7');
      const thunderTwoHighText = auditHandRoot.findByClass('iw-preview-ribbon')!.allText();
      expect(thunderTwoHighText).toContain('雷+1跳');
      expect(thunderTwoHighText).not.toContain('范围');

      auditHand.clearSelection();
      auditHand.update({
        hand: elemHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [],
      });
      auditWin.dispatchKey('5');
      const thunderSingleRibbon = auditHandRoot.findByClass('iw-preview-ribbon')!;
      expect(thunderSingleRibbon.allText()).toContain('雷-1跳');
      expect(thunderSingleRibbon.allText()).not.toContain('范围');
      expect(
        thunderSingleRibbon
          .findAllByClass('iw-preview-power-pill')
          .some((el) => el.classList.contains('is-nerf') && el.textContent === '雷-1跳'),
      ).toBe(true);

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

  it('审计复现 1.2：computeHandPreview 按 nightNumber (7/14/20) 自动推导 isBossNight，与 CardEngine 剪灯煞 ×1.45 完全一致', () => {
    const pairHand: Card[] = [
      { id: 'bs1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'bs2', element: 'ember', rank: 6, seal: 'none' },
    ];
    const shearsWick: WickState[] = [{ id: 'wick_boss_shears', sect: 'misc', stacks: 0 }];

    // 第 14 夜（Boss 夜）仅传 nightNumber 不传 isBossNight -> 必须触发 Boss ×1.45（而非偶夜 +40 筹码）
    const night14Boss = computeHandPreview(pairHand, [0, 1], {
      wicks: shearsWick,
      nightNumber: 14,
    })!;
    // Pair base 16+6+6=28 chips, base mult 2 * 1.45 (shears boss) * 1.1 (pair power) = 3.19
    expect(night14Boss.estimatedChips).toBe(28);
    expect(night14Boss.estimatedMult).toBe(3.19);

    // 第 7 夜（Boss 夜）仅传 nightNumber -> 触发 Boss ×1.45（而非奇夜 ×1.4）
    const night7Boss = computeHandPreview(pairHand, [0, 1], {
      wicks: shearsWick,
      nightNumber: 7,
    })!;
    expect(night7Boss.estimatedMult).toBe(3.19);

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

  it('构筑推牌型明示与反乱按指路：顶部共鸣条显示推牌型短标，乱按散牌提示手中更优牌型，凑出构筑招牌牌型亮起契合高光', () => {
    // 1. 顶部 5 大门派共鸣 specialtyTag 映射：激活显示推牌型，未激活返回 null
    const allFiveRes = [
      ...computeSectResonanceView([
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      ]),
      ...computeSectResonanceView([
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ]),
      ...computeSectResonanceView([
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ]),
    ];
    const tagOf = (sect: string, active: boolean) =>
      allFiveRes.find((r) => r.sectId === sect && Boolean(r.activeTier) === active)?.specialtyTag;

    expect(tagOf('ember', true)).toBe('推散/两对');
    expect(tagOf('frost', true)).toBe('推同素');
    expect(tagOf('thunder', true)).toBe('推顺子');
    expect(tagOf('shadow', true)).toBe('推三条系');
    expect(tagOf('misc', true)).toBe('推两对/融合');
    expect(tagOf('shadow', false)).toBeNull();

    // 2. 霜门同素构筑（中期带藏霜袖，留手霜牌提供正倍率 -> 非保底真实 ×0.3 衰减）：
    //    同一手牌「乱按 1 张」vs「凑 4 张霜同素」形成鲜明视觉与收益反差
    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ];
    const frostTestHand: readonly Card[] = [
      { id: 'ff_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'ff_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'ff_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'ff_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'ff_f9', element: 'frost', rank: 9, seal: 'cinnabar' },
      { id: 'ff_s2', element: 'shadow', rank: 2, seal: 'none' },
    ];

    const mashed = computeHandPreview(frostTestHand, [0], {
      wicks: frostWicks,
      manualLevels: { flush: 4 },
    })!;
    expect(mashed.handType).toBe('high_card');
    expect(mashed.handPowerMult).toBe(0.3);
    expect(mashed.isHandPowerFloored).toBe(false);
    expect(mashed.buildSynergyLabels).toEqual([]);
    expect(mashed.betterHandHint).not.toBeNull();
    expect(mashed.betterHandHint!.handType).toBe('flush');
    expect(mashed.betterHandHint!.handName).toBe('同元素');
    expect(mashed.betterHandHint!.powerRatioVsCurrent).toBe(5.1);

    const thoughtful = computeHandPreview(frostTestHand, [1, 2, 3, 4], {
      wicks: frostWicks,
      manualLevels: { flush: 4 },
    })!;
    expect(thoughtful.handType).toBe('flush');
    expect(thoughtful.betterHandHint).toBeNull();
    expect(thoughtful.buildSynergyLabels.some((s) => s.includes('霜门·同素专精'))).toBe(true);
    expect(thoughtful.estimatedScore).toBeGreaterThan(mashed.estimatedScore * 20);

    // 3. 雷门跳点 4 张顺子构筑：findBetterHandOpportunity 尊重规则灯芯（步雷诀+跳电弧），乱按时精准提示「顺子 5.4×」
    const thunderWicks: readonly WickState[] = [
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
    ];
    const gappedStraightHand: readonly Card[] = [
      { id: 'ts_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'ts_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'ts_t5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'ts_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'ts_s10', element: 'shadow', rank: 10, seal: 'none' },
    ];
    const thunderMash = computeHandPreview(gappedStraightHand, [4], {
      wicks: thunderWicks,
      manualLevels: { high_card: 4 },
    })!;
    expect(thunderMash.isHandPowerFloored).toBe(false);
    expect(thunderMash.betterHandHint?.handType).toBe('straight');
    expect(thunderMash.betterHandHint?.powerRatioVsCurrent).toBe(5.4);
    expect(
      findBetterHandOpportunity(
        [
          { id: 'h1', element: 'ember', rank: 1, seal: 'none' },
          { id: 'h2', element: 'frost', rank: 4, seal: 'none' },
          { id: 'h3', element: 'shadow', rank: 9, seal: 'none' },
        ],
        {},
        0.3,
      ),
    ).toBeNull();

    // 4. 燃灰窑伴弃散牌构筑：故意打 1 张高点 + 2 张伴弃杂牌属于正向构筑契合，绝不误报乱按警告
    const ashKilnPreview = computeHandPreview(frostTestHand, [0, 1, 5], {
      wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
    })!;
    expect(ashKilnPreview.handType).toBe('high_card');
    expect(ashKilnPreview.buildSynergyLabels.some((s) => s.includes('燃灰窑'))).toBe(true);
    expect(ashKilnPreview.betterHandHint).toBeNull();

    // 5. DOM 实测：WickBarUI 渲染 .iw-sect-specialty，HandUI 在乱按与凑成招牌牌型间切换 .is-mash-warn / .is-synergy-hit
    class TinyEl {
      id = '';
      tagName: string;
      private _cls = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      offsetWidth = 60;
      dataset: Record<string, string> = {};
      children: TinyEl[] = [];
      parent: TinyEl | null = null;
      ownerDocument: TinyDoc;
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
      constructor(doc: TinyDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._cls;
      }
      set className(v: string) {
        this._cls = v;
      }
      get lastChild(): TinyEl | null {
        return this.children[this.children.length - 1] ?? null;
      }
      appendChild(c: TinyEl): TinyEl {
        c.parent = this;
        this.children.push(c);
        return c;
      }
      append(...nodes: TinyEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: TinyEl[]): void {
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
      blur(): void {}
      findByClass(cls: string): TinyEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): TinyEl[] {
        const out: TinyEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class TinyDoc {
      defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        setTimeout: () => 1,
        clearTimeout: () => undefined,
      };
      head: TinyEl;
      private styleEl: TinyEl | null = null;
      constructor() {
        this.head = new TinyEl(this, 'head');
      }
      getElementById(id: string): TinyEl | null {
        return this.styleEl && this.styleEl.id === id ? this.styleEl : null;
      }
      createElement(tag: string): TinyEl {
        const el = new TinyEl(this, tag);
        if (tag === 'style') this.styleEl = el;
        return el;
      }
    }

    const tDoc = new TinyDoc();
    const wRoot = new TinyEl(tDoc, 'div');
    const bar = new WickBarUI();
    bar.mount(wRoot as unknown as HTMLElement);
    try {
      bar.update({ wicks: frostWicks });
      const specTags = wRoot.findAllByClass('iw-sect-specialty').map((e) => e.textContent);
      expect(specTags).toEqual(['推同素']);
    } finally {
      bar.destroy();
    }

    const hRoot = new TinyEl(tDoc, 'div');
    const hand = new HandUI();
    hand.mount(hRoot as unknown as HTMLElement);
    try {
      hand.update({
        hand: frostTestHand,
        handLimit: 8,
        drawPileCount: 16,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: frostWicks,
        manualLevels: { flush: 4 },
      });
      const cards = hRoot.findAllByClass('iw-card');
      // 乱按第 1 张散牌 -> 出现 .is-mash-warn、真实总分差指路徽标与施放键警示
      cards[0]!.click();
      const ribbon = hRoot.findByClass('iw-preview-ribbon')!;
      expect(ribbon.classList.contains('is-mash-warn')).toBe(true);
      expect(ribbon.classList.contains('is-synergy-hit')).toBe(false);
      expect(hRoot.findByClass('iw-preview-hint-pill')!.textContent).toBe(
        `可凑「同元素」≈${mashed.betterHandHint!.estimatedBestScore}（${mashed.betterHandHint!.scoreRatioVsCurrent}×分）`,
      );
      expect(hRoot.findByClass('iw-cast-btn-sub')!.textContent).toBe(
        `衰减·凑同元素 ${Math.round(mashed.betterHandHint!.scoreRatioVsCurrent!)}×`,
      );

      // 改选 4 张霜牌 -> 切换为 .is-synergy-hit、契合构筑徽标，不再显示乱按指路
      hand.clearSelection();
      const refreshedCards = hRoot.findAllByClass('iw-card');
      for (const idx of [1, 2, 3, 4]) refreshedCards[idx]!.click();
      expect(ribbon.classList.contains('is-synergy-hit')).toBe(true);
      expect(ribbon.classList.contains('is-mash-warn')).toBe(false);
      expect(hRoot.findByClass('iw-preview-hint-pill')).toBeNull();
      expect(hRoot.findByClass('iw-preview-synergy-pill')!.textContent).toContain('✦ 契合 · 霜门·同素专精');
      expect(hRoot.findByClass('iw-cast-btn-sub')!.textContent).toContain('✦ 契合构筑');
    } finally {
      hand.destroy();
    }
  });

  it('Track C 回归：BUG-1 雷公徒预览+2跳、BUG-3a/3b/3c/3d 构筑推牌守卫与 12 牌零盲区、BUG-4a 左到右选牌序、BUG-4c 灯芯阶段标签', () => {
    class CEl {
      id = '';
      tagName: string;
      private _cls = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      offsetWidth = 60;
      dataset: Record<string, string> = {};
      children: CEl[] = [];
      parent: CEl | null = null;
      ownerDocument: CDoc;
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
      constructor(doc: CDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._cls;
      }
      set className(v: string) {
        this._cls = v;
      }
      get lastChild(): CEl | null {
        return this.children[this.children.length - 1] ?? null;
      }
      appendChild(c: CEl): CEl {
        c.parent = this;
        this.children.push(c);
        return c;
      }
      append(...nodes: CEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: CEl[]): void {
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
      blur(): void {}
      findByClass(cls: string): CEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): CEl[] {
        const out: CEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class CDoc {
      defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        setTimeout: () => 1,
        clearTimeout: () => undefined,
      };
      head: CEl;
      private styleEl: CEl | null = null;
      constructor() {
        this.head = new CEl(this, 'head');
      }
      getElementById(id: string): CEl | null {
        return this.styleEl && this.styleEl.id === id ? this.styleEl : null;
      }
      createElement(tag: string): CEl {
        const el = new CEl(this, tag);
        if (tag === 'style') this.styleEl = el;
        return el;
      }
    }

    // -----------------------------------------------------------------------
    // 1. BUG-1 UI：thunder_disciple 在 HandUI 预览徽章含 +2 行者雷链跳数，且绝不篡改 scoringResult.spellModifiers.chainBonus
    // -----------------------------------------------------------------------
    {
      const doc = new CDoc();
      const root = new CEl(doc, 'div');
      let lastObservedChainBonus = -1;
      const handUI = new HandUI({
        onSelectionChange: (_indices, preview) => {
          lastObservedChainBonus = preview?.scoringResult.spellModifiers.chainBonus ?? -1;
        },
      });
      handUI.mount(root as unknown as HTMLElement);
      try {
        const thunderHand: readonly Card[] = [
          { id: 'td_t6', element: 'thunder', rank: 6, seal: 'none' },
          { id: 'td_t6b', element: 'thunder', rank: 6, seal: 'none' },
          { id: 'td_e5', element: 'ember', rank: 5, seal: 'none' },
        ];
        const thunderWicks: readonly WickState[] = [
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
        ];
        handUI.update({
          hand: thunderHand,
          handLimit: 8,
          drawPileCount: 12,
          discardPileCount: 0,
          drawProgress: 0.1,
          castCooldownRemaining: 0,
          walkerId: 'thunder_disciple',
          wicks: thunderWicks,
        });
        const cards = root.findAllByClass('iw-card');
        cards[0]!.click();
        cards[1]!.click();

        // 铜铃(+1) + 2雷(+1) = 引擎 chainBonus 2；HandUI 预览叠加雷公徒(+2) 显示「雷+4跳」
        expect(lastObservedChainBonus).toBe(2);
        const ribbonText = root.findByClass('iw-preview-ribbon')!.allText();
        expect(ribbonText).toContain('雷+4跳');

        // 仅单选烬牌时，不显示雷链跳数徽章
        handUI.clearSelection();
        root.findAllByClass('iw-card')[2]!.click();
        expect(root.findByClass('iw-preview-ribbon')!.allText()).not.toContain('跳');

        // 零灯芯雷公徒打雷对子（不触发单牌 -1 跳）显示「雷+2跳」，且引擎 chainBonus 保持 0；
        // 打单张雷散牌时引擎 chainBonus = -1，叠加雷公徒(+2) 显示「雷+1跳」
        handUI.clearSelection();
        handUI.update({
          hand: thunderHand,
          handLimit: 8,
          drawPileCount: 12,
          discardPileCount: 0,
          drawProgress: 0.1,
          castCooldownRemaining: 0,
          walkerId: 'thunder_disciple',
          wicks: [],
        });
        root.findAllByClass('iw-card')[0]!.click();
        root.findAllByClass('iw-card')[1]!.click();
        expect(lastObservedChainBonus).toBe(0);
        expect(root.findByClass('iw-preview-ribbon')!.allText()).toContain('雷+2跳');

        handUI.clearSelection();
        root.findAllByClass('iw-card')[0]!.click();
        expect(lastObservedChainBonus).toBe(-1);
        expect(root.findByClass('iw-preview-ribbon')!.allText()).toContain('雷+1跳');
      } finally {
        handUI.destroy();
      }
    }

    // -----------------------------------------------------------------------
    // 2. BUG-3a：2 烬下单出 1 张烬牌（即便在自定义无 minNonScoringCards 的 sectCatalog 下）绝不亮 ✦ 契合，正常报 .is-mash-warn + betterHandHint
    // -----------------------------------------------------------------------
    {
      const emberWicks: readonly WickState[] = [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
      ];
      const emberHand: readonly Card[] = [
        { id: 'e3a_1', element: 'ember', rank: 9, seal: 'none' },
        { id: 'e3a_2', element: 'ember', rank: 6, seal: 'none' },
        { id: 'e3a_3', element: 'frost', rank: 6, seal: 'none' },
        { id: 'e3a_4', element: 'thunder', rank: 4, seal: 'none' },
      ];
      // 构造自定义 sectCatalog，刻意去掉 minNonScoringCards，检验 UI 侧防御守卫
      const customSects = {
        ...SECTS,
        ember: {
          ...SECTS.ember,
          tiers: SECTS.ember.tiers.map((t) => ({
            ...t,
            handTypeBonus: t.handTypeBonus
              ? { ...t.handTypeBonus, minNonScoringCards: 0 }
              : undefined,
          })),
        },
      };

      const singleEmberPreview = computeHandPreview(emberHand, [0], {
        wicks: emberWicks,
        sectCatalog: customSects,
      })!;
      expect(singleEmberPreview.handType).toBe('high_card');
      expect(singleEmberPreview.isHandPowerFloored).toBe(false);
      expect(singleEmberPreview.buildSynergyLabels).toEqual([]);
      expect(singleEmberPreview.betterHandHint?.handType).toBe('pair');

      const doc = new CDoc();
      const root = new CEl(doc, 'div');
      const handUI = new HandUI();
      handUI.mount(root as unknown as HTMLElement);
      try {
        handUI.update({
          hand: emberHand,
          handLimit: 8,
          drawPileCount: 12,
          discardPileCount: 0,
          drawProgress: 0.1,
          castCooldownRemaining: 0,
          wicks: emberWicks,
        });
        root.findAllByClass('iw-card')[0]!.click();
        const ribbon = root.findByClass('iw-preview-ribbon')!;
        expect(ribbon.classList.contains('is-synergy-hit')).toBe(false);
        expect(ribbon.classList.contains('is-mash-warn')).toBe(true);
        expect(root.findByClass('iw-preview-synergy-pill')).toBeNull();
        expect(root.findByClass('iw-preview-hint-pill')!.textContent).toBe(
          `可凑「对子」≈${singleEmberPreview.betterHandHint!.estimatedBestScore}（${singleEmberPreview.betterHandHint!.scoreRatioVsCurrent}×分）`,
        );
        expect(root.findByClass('iw-cast-btn-sub')!.textContent).toBe(
          `衰减·凑对子 ${singleEmberPreview.betterHandHint!.scoreRatioVsCurrent}×`,
        );
      } finally {
        handUI.destroy();
      }
    }

    // -----------------------------------------------------------------------
    // 3. BUG-3b：首夜裸装 isHandPowerFloored === true 不显示自相矛盾的「乱按衰减！」与「威能 3.7×」
    // -----------------------------------------------------------------------
    {
      const night1PairHand: readonly Card[] = [
        { id: 'n1_e9', element: 'ember', rank: 9, seal: 'none' },
        { id: 'n1_f5', element: 'frost', rank: 5, seal: 'none' },
        { id: 'n1_t5', element: 'thunder', rank: 5, seal: 'none' },
        { id: 'n1_s2', element: 'shadow', rank: 2, seal: 'none' },
      ];
      const pairFloored = computeHandPreview(night1PairHand, [0], { wicks: [] })!;
      expect(pairFloored.isHandPowerFloored).toBe(true);
      expect(pairFloored.betterHandHint?.handType).toBe('pair');
      // 有效分母为保底 1.0：1.1 / 1.0 = 1.1（绝非 1.1 / 0.3 = 3.7！）
      expect(pairFloored.betterHandHint?.powerRatioVsCurrent).toBe(1.1);

      const doc = new CDoc();
      const root = new CEl(doc, 'div');
      const handUI = new HandUI();
      handUI.mount(root as unknown as HTMLElement);
      try {
        handUI.update({
          hand: night1PairHand,
          handLimit: 8,
          drawPileCount: 20,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
          wicks: [],
        });
        root.findAllByClass('iw-card')[0]!.click();
        const ribbon = root.findByClass('iw-preview-ribbon')!;
        expect(ribbon.classList.contains('is-mash-warn')).toBe(false);
        expect(root.findByClass('iw-preview-power-pill')!.textContent).toBe('孤符保底 1×');
        // 即使 N1 孤符保底 1×，也用真实预估总分差直观提示偏亏（绝不出现 3.7× 或「乱按衰减！」）
        expect(pairFloored.betterHandHint?.estimatedBestScore).toBeGreaterThan(
          pairFloored.estimatedScore * 2,
        );
        expect(pairFloored.betterHandHint?.scoreRatioVsCurrent).toBeGreaterThanOrEqual(3);
        expect(root.findByClass('iw-preview-hint-pill')!.textContent).toBe(
          `可凑「对子」≈${pairFloored.betterHandHint!.estimatedBestScore}（${pairFloored.betterHandHint!.scoreRatioVsCurrent}×分）`,
        );
        expect(root.findByClass('iw-cast-btn-sub')!.textContent).toBe(
          `偏亏·凑对子 ${pairFloored.betterHandHint!.scoreRatioVsCurrent}×`,
        );
        expect(ribbon.allText()).not.toContain('3.7');
        expect(root.allText()).not.toContain('乱按衰减');

        // 同素在 N1 保底 1× 下同样优先展示真实预估总分差且绝不标「乱按衰减！」
        const night1FlushHand: readonly Card[] = [
          { id: 'nf_e9', element: 'ember', rank: 9, seal: 'none' },
          { id: 'nf_f1', element: 'frost', rank: 1, seal: 'none' },
          { id: 'nf_f3', element: 'frost', rank: 3, seal: 'none' },
          { id: 'nf_f5', element: 'frost', rank: 5, seal: 'none' },
          { id: 'nf_f7', element: 'frost', rank: 7, seal: 'none' },
          { id: 'nf_f10', element: 'frost', rank: 10, seal: 'none' },
        ];
        const flushFloored = computeHandPreview(night1FlushHand, [0], { wicks: [] })!;
        expect(flushFloored.betterHandHint?.powerRatioVsCurrent).toBe(1.5);
        handUI.clearSelection();
        handUI.update({
          hand: night1FlushHand,
          handLimit: 8,
          drawPileCount: 20,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
          wicks: [],
        });
        root.findAllByClass('iw-card')[0]!.click();
        expect(ribbon.classList.contains('is-mash-warn')).toBe(false);
        expect(root.findByClass('iw-preview-hint-pill')!.textContent).toBe(
          `可凑「同元素」≈${flushFloored.betterHandHint!.estimatedBestScore}（${flushFloored.betterHandHint!.scoreRatioVsCurrent}×分）`,
        );
        expect(root.findByClass('iw-cast-btn-sub')!.textContent).toBe(
          `偏亏·凑同元素 ${flushFloored.betterHandHint!.scoreRatioVsCurrent}×`,
        );
      } finally {
        handUI.destroy();
      }
    }

    // -----------------------------------------------------------------------
    // 4. BUG-3c：2 霜激活（boundElement='frost'）时，手牌含「烬同素 vs 霜四条」绝不误把异色烬同素排在霜四条前面
    // -----------------------------------------------------------------------
    {
      const twoFrostWicks: readonly WickState[] = [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ];
      // 5 张烬牌凑烬同素（1.52，异色不吃霜门专精）+ 4 张霜 8 凑霜四条（1.85）
      const crossElemHand: readonly Card[] = [
        { id: 'ce_e1', element: 'ember', rank: 1, seal: 'none' },
        { id: 'ce_e3', element: 'ember', rank: 3, seal: 'none' },
        { id: 'ce_e5', element: 'ember', rank: 5, seal: 'none' },
        { id: 'ce_e7', element: 'ember', rank: 7, seal: 'none' },
        { id: 'ce_e10', element: 'ember', rank: 10, seal: 'none' },
        { id: 'ce_f8a', element: 'frost', rank: 8, seal: 'none' },
        { id: 'ce_f8b', element: 'frost', rank: 8, seal: 'none' },
        { id: 'ce_f8c', element: 'frost', rank: 8, seal: 'none' },
        { id: 'ce_f8d', element: 'frost', rank: 8, seal: 'none' },
      ];
      const crossPreview = computeHandPreview(crossElemHand, [0], {
        wicks: twoFrostWicks,
        effectiveMaxHandSize: 10,
      })!;
      expect(crossPreview.betterHandHint?.handType).toBe('four_of_a_kind');

      // 反例验证：若同素本身是霜同素（满足 boundElement='frost'），则 1.52 + 0.35 = 1.87 > 1.85，正确推荐霜同素
      const matchingElemHand: readonly Card[] = [
        { id: 'me_f1', element: 'frost', rank: 1, seal: 'none' },
        { id: 'me_f3', element: 'frost', rank: 3, seal: 'none' },
        { id: 'me_f5', element: 'frost', rank: 5, seal: 'none' },
        { id: 'me_f7', element: 'frost', rank: 7, seal: 'none' },
        { id: 'me_f10', element: 'frost', rank: 10, seal: 'none' },
        { id: 'me_e8a', element: 'ember', rank: 8, seal: 'none' },
        { id: 'me_e8b', element: 'ember', rank: 8, seal: 'none' },
        { id: 'me_e8c', element: 'ember', rank: 8, seal: 'none' },
        { id: 'me_e8d', element: 'ember', rank: 8, seal: 'none' },
      ];
      const matchPreview = computeHandPreview(matchingElemHand, [5], {
        wicks: twoFrostWicks,
        effectiveMaxHandSize: 10,
      })!;
      expect(matchPreview.betterHandHint?.handType).toBe('flush');
    }

    // -----------------------------------------------------------------------
    // 5. BUG-3d：10–12 张扩手牌中，第 9–12 张组成的四条 / 同素 / 顺子均能被精准发现（零截断盲区）
    // -----------------------------------------------------------------------
    {
      const filler8: readonly Card[] = [
        { id: 'fl_0', element: 'ember', rank: 1, seal: 'none' },
        { id: 'fl_1', element: 'frost', rank: 2, seal: 'none' },
        { id: 'fl_2', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'fl_3', element: 'shadow', rank: 5, seal: 'none' },
        { id: 'fl_4', element: 'ember', rank: 7, seal: 'none' },
        { id: 'fl_5', element: 'frost', rank: 8, seal: 'none' },
        { id: 'fl_6', element: 'thunder', rank: 10, seal: 'none' },
        { id: 'fl_7', element: 'shadow', rank: 1, seal: 'none' },
      ];

      // 12 张牌：第 9–12 张（下标 8..11）凑成四条 9
      const twelveFourKind: readonly Card[] = [
        ...filler8,
        { id: 'fk_0', element: 'ember', rank: 9, seal: 'none' },
        { id: 'fk_1', element: 'frost', rank: 9, seal: 'none' },
        { id: 'fk_2', element: 'thunder', rank: 9, seal: 'none' },
        { id: 'fk_3', element: 'shadow', rank: 9, seal: 'none' },
      ];
      expect(findBetterHandOpportunity(twelveFourKind, {}, 0.3)?.handType).toBe('four_of_a_kind');

      // 12 张牌：第 9–12 张全霜牌 + 下标 5 的霜 8 凑成 5 张霜同素（前 8 张仅有 1 张霜且全手无顺子/三条，截断时绝无同素）
      const twelveFlush: readonly Card[] = [
        { id: 'ff0', element: 'ember', rank: 1, seal: 'none' },
        { id: 'ff1', element: 'thunder', rank: 2, seal: 'none' },
        { id: 'ff2', element: 'shadow', rank: 4, seal: 'none' },
        { id: 'ff3', element: 'ember', rank: 5, seal: 'none' },
        { id: 'ff4', element: 'thunder', rank: 7, seal: 'none' },
        { id: 'ff5', element: 'frost', rank: 8, seal: 'none' },
        { id: 'ff6', element: 'shadow', rank: 10, seal: 'none' },
        { id: 'ff7', element: 'ember', rank: 2, seal: 'none' },
        { id: 'ff8', element: 'frost', rank: 1, seal: 'none' },
        { id: 'ff9', element: 'frost', rank: 4, seal: 'none' },
        { id: 'ff10', element: 'frost', rank: 7, seal: 'none' },
        { id: 'ff11', element: 'frost', rank: 10, seal: 'none' },
      ];
      expect(findBetterHandOpportunity(twelveFlush, {}, 0.3)?.handType).toBe('flush');

      // 11 张牌：第 9–11 张补齐 5-6-7-8-9 / 6-7-8-9-10 顺子（前 8 张最大仅 2 连且全手无三条/同素，截断时绝无顺子）
      const elevenStraight: readonly Card[] = [
        { id: 'st0', element: 'ember', rank: 1, seal: 'none' },
        { id: 'st1', element: 'frost', rank: 1, seal: 'none' },
        { id: 'st2', element: 'thunder', rank: 3, seal: 'none' },
        { id: 'st3', element: 'shadow', rank: 3, seal: 'none' },
        { id: 'st4', element: 'ember', rank: 5, seal: 'none' },
        { id: 'st5', element: 'frost', rank: 6, seal: 'none' },
        { id: 'st6', element: 'thunder', rank: 10, seal: 'none' },
        { id: 'st7', element: 'shadow', rank: 10, seal: 'none' },
        { id: 'st8', element: 'ember', rank: 7, seal: 'none' },
        { id: 'st9', element: 'frost', rank: 8, seal: 'none' },
        { id: 'st10', element: 'thunder', rank: 9, seal: 'none' },
      ];
      expect(findBetterHandOpportunity(elevenStraight, {}, 0.3)?.handType).toBe('straight');
    }

    // -----------------------------------------------------------------------
    // 6. BUG-4a：HandUI 先点右侧牌再点左侧牌，getSelectedHandIndices() 与 onCast 严格按视觉从左到右顺序返回
    // -----------------------------------------------------------------------
    {
      const doc = new CDoc();
      const root = new CEl(doc, 'div');
      let castedIndices: readonly number[] = [];
      let castedScore = 0;
      const handUI = new HandUI({
        onCast: (indices, preview) => {
          castedIndices = indices;
          castedScore = preview?.estimatedScore ?? 0;
        },
      });
      handUI.mount(root as unknown as HTMLElement);
      try {
        const orderHand: readonly Card[] = [
          { id: 'ord_frost_glaze', element: 'frost', rank: 7, seal: 'glaze' },
          { id: 'ord_ember_cinnabar', element: 'ember', rank: 7, seal: 'cinnabar' },
        ];
        handUI.update({
          hand: orderHand,
          handLimit: 8,
          drawPileCount: 10,
          discardPileCount: 0,
          drawProgress: 0.1,
          castCooldownRemaining: 0,
        });

        // 入牌序下：屏幕从左到右为 [0:霜7(琉璃), 1:烬7(朱砂)]
        // 故意先点右侧 [1]，再点左侧 [0] -> 必须按视觉左到右返回 [0, 1]！
        const drawCards = root.findAllByClass('iw-card');
        drawCards[1]!.click();
        drawCards[0]!.click();
        expect(handUI.getSelectedHandIndices()).toEqual([0, 1]);

        // 切到按元素排序：视觉从左到右变为 [1:烬7(朱砂), 0:霜7(琉璃)]
        // 选牌顺序自动跟随视觉左→右变为 [1, 0]（朱砂+4 先于 琉璃×1.5，倍率 9.9 > 7.7！）
        handUI.setSortMode('element');
        expect(handUI.getSelectedHandIndices()).toEqual([1, 0]);

        // 清空后在按元素排序下故意先点右侧(霜7)再点左侧(烬7)，仍严格返回视觉左到右 [1, 0]
        handUI.clearSelection();
        const elemCards = root.findAllByClass('iw-card');
        expect(elemCards[0]!.dataset.cardId).toBe('ord_ember_cinnabar');
        expect(elemCards[1]!.dataset.cardId).toBe('ord_frost_glaze');
        elemCards[1]!.click();
        elemCards[0]!.click();
        expect(handUI.getSelectedHandIndices()).toEqual([1, 0]);

        // 点击施放按钮，onCast 收到 [1, 0] 且预览分数为 (16+7+7) * ((2+4)*1.5*1.1) = 30 * 9.9 = 297
        root.findByClass('iw-cast-btn')!.click();
        expect(castedIndices).toEqual([1, 0]);
        expect(castedScore).toBe(297);
      } finally {
        handUI.destroy();
      }
    }

    // -----------------------------------------------------------------------
    // 7. BUG-4c UI：WickBarUI 悬停提示展示灯芯触发阶段标签（逐牌 / 留手 / 总分 / 事件 / 改规则）
    // -----------------------------------------------------------------------
    {
      expect(getWickPhaseLabels(WICKS_BY_ID.wick_frozen_sleeve)).toEqual(['留手结算']);
      expect(getWickPhaseLabels(WICKS_BY_ID.wick_eternal_rime)).toEqual(['留手结算', '改规则']);
      expect(getWickPhaseLabels(WICKS_BY_ID.wick_remnant_ember)).toEqual(['逐牌结算']);
      expect(getWickPhaseLabels(WICKS_BY_ID.wick_gleaner)).toEqual(['总分结算', '事件触发']);
      expect(getWickPhaseLabels(WICKS_BY_ID.wick_shadow_follow)).toEqual(['事件触发']);

      const doc = new CDoc();
      const root = new CEl(doc, 'div');
      const bar = new WickBarUI();
      bar.mount(root as unknown as HTMLElement);
      try {
        bar.update({
          wicks: [
            { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
            { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
            { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
            { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
          ],
        });
        const slots = root.findAllByClass('iw-wick-slot');
        const phaseTextsOf = (slotIdx: number) =>
          slots[slotIdx]!.findAllByClass('iw-tip-phase-pill').map((el) => el.textContent);

        expect(phaseTextsOf(0)).toEqual(['留手结算']);
        expect(phaseTextsOf(1)).toEqual(['留手结算', '改规则']);
        expect(phaseTextsOf(2)).toEqual(['逐牌结算']);
        expect(phaseTextsOf(3)).toEqual(['总分结算', '事件触发']);
      } finally {
        bar.destroy();
      }
    }
  });

  it('斗场 765cea8 手感与 Scale.FIT 协同回归：冷却尾帧统一、onCast=false 保选牌、抽屉右键防误施与飘分容器夹取', () => {
    const hand: readonly Card[] = [
      { id: 'sf_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'sf_f7', element: 'frost', rank: 7, seal: 'none' },
    ];

    class MiniEl {
      readonly tagName: string;
      readonly ownerDocument: MiniDoc;
      className = '';
      textContent = '';
      disabled = false;
      clientWidth = 0;
      clientHeight = 0;
      readonly style: Record<string, string> & { setProperty(k: string, v: string): void } = Object.assign(
        {} as Record<string, string>,
        {
          setProperty(this: Record<string, string>, k: string, v: string): void {
            this[k] = v;
          },
        },
      );
      readonly dataset: Record<string, string> = {};
      readonly children: MiniEl[] = [];
      parentElement: MiniEl | null = null;
      private readonly listeners = new Map<string, ((ev: unknown) => void)[]>();
      readonly classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          names.forEach((n) => set.add(n));
          this.className = [...set].join(' ');
        },
        remove: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          names.forEach((n) => set.delete(n));
          this.className = [...set].join(' ');
        },
        toggle: (name: string, force?: boolean) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const has = set.has(name);
          const next = force === undefined ? !has : force;
          if (next) set.add(name);
          else set.delete(name);
          this.className = [...set].join(' ');
          return next;
        },
        contains: (name: string) => this.className.split(/\s+/).includes(name),
      };
      constructor(doc: MiniDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(name: string, value: string): void {
        if (name.startsWith('data-')) {
          const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
          this.dataset[key] = value;
        }
      }
      appendChild(child: MiniEl): MiniEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MiniEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: MiniEl[]): void {
        this.children.length = 0;
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      closest(selector: string): MiniEl | null {
        const classes = selector
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.startsWith('.'))
          .map((s) => s.slice(1));
        let cur: MiniEl | null = this;
        while (cur) {
          if (classes.some((c) => cur!.classList.contains(c))) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      findByClass(cls: string): MiniEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string, out: MiniEl[] = []): MiniEl[] {
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) c.findAllByClass(cls, out);
        return out;
      }
    }

    class MiniDoc {
      private readonly winListeners = new Map<string, ((ev: unknown) => void)[]>();
      readonly head = { appendChild: () => undefined };
      readonly defaultView = {
        innerWidth: 960,
        innerHeight: 540,
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
          const list = this.winListeners.get(type) ?? [];
          list.push(fn);
          this.winListeners.set(type, list);
        },
        removeEventListener: (type: string, fn: (ev: unknown) => void) => {
          const list = this.winListeners.get(type);
          if (!list) return;
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        },
        setTimeout: () => 1,
        clearTimeout: () => undefined,
      };
      getElementById(): unknown {
        return { id: 'inkwick-ui-styles' };
      }
      createElement(tag: string): MiniEl {
        return new MiniEl(this, tag);
      }
      dispatchWindow(type: string, ev: unknown): void {
        for (const fn of this.winListeners.get(type) ?? []) fn(ev);
      }
    }

    // 1. HandUI：冷却尾帧 0.015s 必须保持 is-cooldown 与 disabled 一致；onCast 返回 false 保选牌；抽屉内右键不误施
    const doc = new MiniDoc();
    const root = new MiniEl(doc, 'div');
    let allowCast = false;
    let castAttempts = 0;
    const handUI = new HandUI({
      bindGlobalContextMenu: true,
      onCast: () => {
        castAttempts += 1;
        return allowCast;
      },
    });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const baseState = {
        hand,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.4,
        castCooldownRemaining: 0.015, // 尾帧（旧版 0.02 阈值会提前移除 is-cooldown 造成假就绪吞键）
        castCooldownTotal: 1.0,
        nightNumber: 2,
      };
      handUI.update(baseState);
      // 未选牌且未满手时，.iw-hand-stage 与 .iw-hand-cards 同步挂上 is-idle-tucked
      expect(root.findByClass('iw-hand-stage')!.classList.contains('is-idle-tucked')).toBe(true);
      expect(root.findByClass('iw-hand-cards')!.classList.contains('is-idle-tucked')).toBe(true);

      // 选中两张牌，在 cdRem=0.015 时仍处于冷却态（is-cooldown 且 disabled，按钮不呈现假就绪）
      const cards = root.findAllByClass('iw-card');
      cards[0]!.click();
      cards[1]!.click();
      expect(handUI.getSelectedHandIndices()).toEqual([0, 1]);
      const castBtn = root.findByClass('iw-cast-btn')!;
      expect(castBtn.classList.contains('is-cooldown')).toBe(true);
      expect(castBtn.disabled).toBe(true);
      expect(root.findByClass('iw-hand-stage')!.classList.contains('is-idle-tucked')).toBe(false);

      // 冷却归位至 0.001（与 ArenaScene <= 0.001 严格对齐），按钮解锁；此时 onCast 返回 false 绝不蒸发选牌
      handUI.update({ ...baseState, castCooldownRemaining: 0.001 });
      expect(castBtn.classList.contains('is-cooldown')).toBe(false);
      expect(castBtn.disabled).toBe(false);
      castBtn.click();
      expect(castAttempts).toBe(1);
      expect(handUI.getSelectedHandIndices()).toEqual([0, 1]);

      // 在 .iw-build-drawer / .iw-paper-panel 内右键绝不触发快施
      allowCast = true;
      const drawer = new MiniEl(doc, 'div');
      drawer.classList.add('iw-build-drawer');
      const drawerChild = new MiniEl(doc, 'span');
      drawer.appendChild(drawerChild);
      let prevented = false;
      doc.dispatchWindow('contextmenu', {
        target: drawerChild,
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented).toBe(false);
      expect(castAttempts).toBe(1);
      expect(handUI.getSelectedHandIndices()).toEqual([0, 1]);

      // 允许施放（返回 true）后清空选牌
      castBtn.click();
      expect(castAttempts).toBe(2);
      expect(handUI.getSelectedHandIndices()).toEqual([]);
    } finally {
      handUI.destroy();
    }

    // 2. ScoreAnimationUI：在 960×540 窗口但 #ui-root 逻辑 1280×720 等比缩放时，头顶飘分按 floatLayerEl.clientWidth/Height 夹取不偏左
    const scoreDoc = new MiniDoc();
    const scoreRoot = new MiniEl(scoreDoc, 'div');
    const scoreUI = new ScoreAnimationUI();
    scoreUI.mount(scoreRoot as unknown as HTMLElement);
    try {
      const floatLayer = scoreRoot.findByClass('iw-score-float-layer')!;
      floatLayer.clientWidth = 1280;
      floatLayer.clientHeight = 720;
      scoreUI.playFloatingFinalScore(1280, { x: 1120, y: 500 });
      const floatEl = floatLayer.findByClass('iw-floating-final-score')!;
      // 若误用 win.innerWidth(960) 会被夹成 870px，改用 clientWidth(1280) 正确保留 1120px
      expect(floatEl.style.left).toBe('1120px');
      expect(floatEl.style.top).toBe('476px');
    } finally {
      scoreUI.destroy();
    }

    // 3. 60Hz 性能优化回归：HP/冲刺/抽牌/燃尽条全部走 transform: scaleX(...) 零布局重排，且牌面悬停复用 pointerenter DOMRect 缓存
    {
      const hudDoc = new MiniDoc();
      const hudRoot = new MiniEl(hudDoc, 'div');
      const hudUI = new HudUI();
      hudUI.mount(hudRoot as unknown as HTMLElement);
      try {
        hudUI.update({
          hp: 45,
          maxHp: 100,
          dashCharges: 1,
          maxDashCharges: 2,
          dashRefillProgress: 0.65,
          night: 3,
          remainingSeconds: 42,
          inkDrops: 80,
          walkerId: 'lantern_bearer',
          wicks: [],
        });
        const hpFill = hudRoot.findByClass('iw-hp-fill')!;
        expect(hpFill.style.transform).toBe('scaleX(0.450)');
        expect(hpFill.style.width).toBeUndefined();

        const refillFills = hudRoot.findAllByClass('iw-dash-refill-fill');
        expect(refillFills[1]!.style.transform).toBe('scaleX(0.65)');
        expect(refillFills[1]!.style.width).toBeUndefined();
      } finally {
        hudUI.destroy();
      }

      const handDoc = new MiniDoc();
      const handRoot = new MiniEl(handDoc, 'div');
      const perfHand = new HandUI({ bindGlobalContextMenu: false });
      perfHand.mount(handRoot as unknown as HTMLElement);
      try {
        perfHand.update({
          hand: [
            { id: 'p1', element: 'ember', rank: 4, seal: 'none' },
            { id: 'p2', element: 'frost', rank: 5, seal: 'none' },
          ],
          handLimit: 2,
          drawPileCount: 10,
          discardPileCount: 0,
          drawProgress: 0.725,
          castCooldownRemaining: 0,
          nightNumber: 2,
        });
        const drawFill = handRoot.findByClass('iw-draw-fill')!;
        const burnFill = handRoot.findByClass('iw-burn-fill')!;
        expect(drawFill.style.transform).toBe('scaleX(0.725)');
        expect(drawFill.style.width).toBeUndefined();
        expect(burnFill.style.transform).toBe('scaleX(0.725)');
        expect(burnFill.style.width).toBeUndefined();

        // 悬停 pointerenter 缓存一次 DOMRect，连续 5 次 pointermove 零额外 getBoundingClientRect 调用
        const cardEl = handRoot.findAllByClass('iw-card')[0]! as MiniEl & {
          getBoundingClientRect?: () => DOMRect;
          dispatch?: (type: string, ev: unknown) => void;
        };
        let rectCalls = 0;
        cardEl.getBoundingClientRect = () => {
          rectCalls += 1;
          return { left: 100, top: 500, width: 80, height: 112 } as DOMRect;
        };
        const listenersMap = (
          cardEl as unknown as { listeners: Map<string, ((ev: unknown) => void)[]> }
        ).listeners;
        for (const fn of listenersMap.get('pointerenter') ?? []) fn({});
        for (let i = 0; i < 5; i++) {
          for (const fn of listenersMap.get('pointermove') ?? []) {
            fn({ clientX: 110 + i * 10, clientY: 540 });
          }
        }
        expect(rectCalls).toBe(1);
        for (const fn of listenersMap.get('pointerleave') ?? []) fn({});
        expect(cardEl.style['--tilt-x']).toBe('0deg');
        expect(cardEl.style['--tilt-y']).toBe('0deg');
      } finally {
        perfHand.destroy();
      }
    }
  });

  // =========================================================================
  // Wave 3 独立只读严审红测（Findings #4 / #8 / #9 / #10 / #11）
  // =========================================================================
  it('独立严审红测 #4：HandUI.tryCast 成功后立即同步清空 DOM 与通知 onSelectionChange，同步 update 不残留选牌，燃尽裁剪亦实时同步', () => {
    class RedEl {
      readonly tagName: string;
      readonly ownerDocument: RedDoc;
      className = '';
      textContent = '';
      disabled = false;
      type = '';
      title = '';
      innerHTML = '';
      offsetWidth = 0;
      offsetHeight = 0;
      parentElement: RedEl | null = null;
      readonly children: RedEl[] = [];
      readonly dataset: Record<string, string> = {};
      readonly listeners = new Map<string, ((ev: unknown) => void)[]>();
      readonly style: Record<string, string | ((k: string, v: string) => void)> = {
        setProperty: (k: string, v: string) => {
          this.style[k] = v;
        },
      };
      readonly classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = [...set].join(' ');
        },
        remove: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this.className = [...set].join(' ');
        },
        toggle: (name: string, force?: boolean) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const has = set.has(name);
          const next = force === undefined ? !has : force;
          if (next) set.add(name);
          else set.delete(name);
          this.className = [...set].join(' ');
          return next;
        },
        contains: (name: string) => this.className.split(/\s+/).filter(Boolean).includes(name),
      };
      constructor(doc: RedDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(name: string, value: string): void {
        if (name.startsWith('data-')) {
          const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
          this.dataset[key] = value;
        }
      }
      appendChild(child: RedEl): RedEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: RedEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: RedEl[]): void {
        this.children.length = 0;
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): RedEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string, out: RedEl[] = []): RedEl[] {
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) c.findAllByClass(cls, out);
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].join(' ');
      }
    }
    class RedDoc {
      readonly head = { appendChild: () => undefined };
      readonly defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        setTimeout: () => 1,
        clearTimeout: () => undefined,
      };
      getElementById(): unknown {
        return { id: 'inkwick-ui-styles' };
      }
      createElement(tag: string): RedEl {
        return new RedEl(this, tag);
      }
    }

    const hand: Card[] = [
      { id: 'c1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'c2', element: 'ember', rank: 6, seal: 'none' },
      { id: 'c3', element: 'frost', rank: 4, seal: 'none' },
    ];
    const baseState = {
      hand,
      handLimit: 8,
      drawPileCount: 16,
      discardPileCount: 0,
      drawProgress: 0.2,
      castCooldownRemaining: 0,
      nightNumber: 2,
    };

    // 4a. onCast 返回 true 且未立刻调 update：DOM 选中态、预览条、施放按钮与 onSelectionChange 必须同步清零
    const selEvents: number[][] = [];
    const docA = new RedDoc();
    const rootA = new RedEl(docA, 'div');
    const handA = new HandUI({
      bindGlobalContextMenu: false,
      onCast: () => true,
      onSelectionChange: (idx) => {
        selEvents.push([...idx]);
      },
    });
    handA.mount(rootA as unknown as HTMLElement);
    try {
      handA.update(baseState);
      rootA.findAllByClass('iw-card')[0]!.click();
      rootA.findAllByClass('iw-card')[1]!.click();
      expect(rootA.findAllByClass('is-selected')).toHaveLength(2);
      rootA.findByClass('iw-cast-btn')!.click();
      expect(rootA.findAllByClass('is-selected')).toHaveLength(0);
      const ribbonA = rootA.findByClass('iw-preview-ribbon')!;
      expect(ribbonA.findByClass('iw-preview-hand-name')).toBeNull();
      expect(ribbonA.findByClass('iw-approx-score')).toBeNull();
      expect(ribbonA.classList.contains('is-build-ready')).toBe(true);
      expect(ribbonA.allText()).toContain('通用推荐');
      expect(rootA.findByClass('iw-cast-btn')!.disabled).toBe(true);
      expect(selEvents[selEvents.length - 1]).toEqual([]);
    } finally {
      handA.destroy();
    }

    // 4b. onCast 内同步调 update(含返手同 ID 牌) 且返回 true：不得留下 .is-selected 残留
    const docB = new RedDoc();
    const rootB = new RedEl(docB, 'div');
    let handB!: HandUI;
    handB = new HandUI({
      bindGlobalContextMenu: false,
      onCast: () => {
        handB.update(baseState);
        return true;
      },
    });
    handB.mount(rootB as unknown as HTMLElement);
    try {
      handB.update(baseState);
      rootB.findAllByClass('iw-card')[0]!.click();
      rootB.findAllByClass('iw-card')[1]!.click();
      rootB.findByClass('iw-cast-btn')!.click();
      expect(rootB.findAllByClass('is-selected')).toHaveLength(0);
      const ribbonB = rootB.findByClass('iw-preview-ribbon')!;
      expect(ribbonB.findByClass('iw-preview-hand-name')).toBeNull();
      expect(ribbonB.findByClass('iw-approx-score')).toBeNull();
      expect(ribbonB.classList.contains('is-build-ready')).toBe(true);
    } finally {
      handB.destroy();
    }

    // 4c. 斗场协同：满手自动燃尽裁剪掉选中牌时，必须同步通知 onSelectionChange
    const pruneEvents: number[][] = [];
    const docC = new RedDoc();
    const rootC = new RedEl(docC, 'div');
    const handC = new HandUI({
      bindGlobalContextMenu: false,
      onSelectionChange: (idx) => {
        pruneEvents.push([...idx]);
      },
    });
    handC.mount(rootC as unknown as HTMLElement);
    try {
      handC.update(baseState);
      rootC.findAllByClass('iw-card')[0]!.click();
      expect(pruneEvents[pruneEvents.length - 1]).toEqual([0]);
      // c1 被燃尽移除
      handC.update({ ...baseState, hand: [hand[1]!, hand[2]!] });
      expect(pruneEvents[pruneEvents.length - 1]).toEqual([]);
    } finally {
      handC.destroy();
    }

    // 4d. 斗场新玩家体检 #5a：未选牌直接按 [E] 给予施放钮轻抖高亮与「先选牌再按 [E]」明确提示，
    //     连续按 [E] 交替类名零回流重放、60Hz 刷新保活、选牌后立即恢复正常且 destroy 安全清定时器
    let keydownCb: ((e: { key: string; repeat?: boolean; preventDefault: () => void }) => void) | null = null;
    const docD = new RedDoc();
    (docD.defaultView as unknown as { addEventListener: (t: string, fn: unknown) => void }).addEventListener = (
      t: string,
      fn: unknown,
    ) => {
      if (t === 'keydown') {
        keydownCb = fn as typeof keydownCb;
      }
    };
    const rootD = new RedEl(docD, 'div');
    const handD = new HandUI({ bindGlobalContextMenu: false });
    handD.mount(rootD as unknown as HTMLElement);
    try {
      handD.update(baseState);
      const castBtn = rootD.findByClass('iw-cast-btn')!;
      const castSub = rootD.findByClass('iw-cast-btn-sub')!;
      expect(keydownCb).not.toBeNull();

      // 首次空选按 [E]
      keydownCb!({ key: 'e', repeat: false, preventDefault: () => undefined });
      expect(castBtn.classList.contains('is-need-select')).toBe(true);
      expect(castBtn.allText()).toContain('先选牌再按 [E]');
      expect(castSub.textContent).toBe('先按 1–8 / 点牌选牌');

      // 60Hz update 期间提示不被立即洗掉
      handD.update({ ...baseState, drawProgress: 0.4 });
      expect(castBtn.allText()).toContain('先选牌再按 [E]');

      // 再次连按 [E] 切换 alt 类名以零回流重放
      keydownCb!({ key: 'E', repeat: false, preventDefault: () => undefined });
      expect(castBtn.classList.contains('is-need-select-alt')).toBe(true);
      expect(castBtn.classList.contains('is-need-select')).toBe(false);

      // 选 1 张牌后立刻清除提示态并切回真实施放预览
      rootD.findAllByClass('iw-card')[0]!.click();
      expect(castBtn.classList.contains('is-need-select')).toBe(false);
      expect(castBtn.classList.contains('is-need-select-alt')).toBe(false);
      expect(castBtn.allText()).not.toContain('先选牌再按 [E]');
    } finally {
      handD.destroy();
    }
  });

  it('独立严审红测 #8：9 张扩手牌结构扫描不得漏掉同素顺子（4顺+5同素）、双元融合顺子与 2杂融合葫芦', () => {
    // 8a. straightMinCards=4, flushMinCards=5：有 frost 2..6 + frost 10 + 3 杂牌（共 9 张），不得因用 frost 10 补位漏掉同素顺子
    const hand8a: Card[] = [
      { id: 'sf2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'sf3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'sf4', element: 'frost', rank: 4, seal: 'none' },
      { id: 'sf5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'sf6', element: 'frost', rank: 6, seal: 'none' },
      { id: 'sf10', element: 'frost', rank: 10, seal: 'none' },
      { id: 'x1', element: 'ember', rank: 1, seal: 'none' },
      { id: 'x2', element: 'thunder', rank: 8, seal: 'none' },
      { id: 'x3', element: 'shadow', rank: 9, seal: 'none' },
    ];
    const hint8a = findBetterHandOpportunity(
      hand8a,
      { straightMinCards: 4, flushMinCards: 5 },
      0.3,
      [],
    );
    expect(hint8a?.handType).toBe('straight_flush');

    // 8b. 融合顺子贪心顺序陷阱：[e1,f1,e2,e3,f4,s5,s8,t9,t10] 必须把 rank1 的 f1 分给霜，命中 顺子·蒸汽爆（无论是否 prefersFusion）
    const hand8b: Card[] = [
      { id: 'e1', element: 'ember', rank: 1, seal: 'none' },
      { id: 'f1', element: 'frost', rank: 1, seal: 'none' },
      { id: 'e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'e3', element: 'ember', rank: 3, seal: 'none' },
      { id: 'f4', element: 'frost', rank: 4, seal: 'none' },
      { id: 's5', element: 'shadow', rank: 5, seal: 'none' },
      { id: 's8', element: 'shadow', rank: 8, seal: 'none' },
      { id: 't9', element: 'thunder', rank: 9, seal: 'none' },
      { id: 't10', element: 'thunder', rank: 10, seal: 'none' },
    ];
    const hint8b = findBetterHandOpportunity(
      hand8b,
      {},
      0.3,
      { handTypes: new Set(['two_pair', 'full_house']), prefersFusion: true, boundElement: null },
    );
    expect(hint8b?.handType).toBe('straight');
    expect(hint8b?.isFusion).toBe(true);
    expect(hint8b?.fusionName).toBe('蒸汽爆');

    const hint8bPlain = findBetterHandOpportunity(hand8b, {}, 0.3, []);
    expect(hint8bPlain?.handType).toBe('straight');
    expect(hint8bPlain?.isFusion).toBe(true);
    expect(hint8bPlain?.fusionName).toBe('蒸汽爆');

    // 8c. 2杂无绑定元素时，9 张手牌 [e8,f8,t8,s8,s5,f5,e1,t2,e3] 的三条代表必须覆盖影+霜，命中 葫芦·寒影缚
    const hand8c: Card[] = [
      { id: 'e8', element: 'ember', rank: 8, seal: 'none' },
      { id: 'f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 't8', element: 'thunder', rank: 8, seal: 'none' },
      { id: 's8', element: 'shadow', rank: 8, seal: 'none' },
      { id: 's5', element: 'shadow', rank: 5, seal: 'none' },
      { id: 'f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'e1', element: 'ember', rank: 1, seal: 'none' },
      { id: 't2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'e3', element: 'ember', rank: 3, seal: 'none' },
    ];
    const hint8c = findBetterHandOpportunity(
      hand8c,
      {},
      0.3,
      { handTypes: new Set(['two_pair', 'full_house']), prefersFusion: true, boundElement: null },
    );
    expect(hint8c?.handType).toBe('full_house');
    expect(hint8c?.isFusion).toBe(true);
    expect(hint8c?.fusionName).toBe('寒影缚');
  });

  it('独立严审红测 #9：.iw-wick-pulse-float 必须向上飘字（top + iw-float-up）避免向下覆盖 .iw-sect-strip', () => {
    let injectedCss = '';
    const styleDoc = {
      getElementById: () => null,
      createElement: () => ({
        id: '',
        set textContent(v: string) {
          injectedCss = v;
        },
        get textContent() {
          return injectedCss;
        },
      }),
      head: { appendChild: () => undefined },
    };
    injectInkwickStyles(styleDoc as unknown as Document);
    const floatBlock = injectedCss.match(/\.iw-wick-pulse-float\s*\{[^}]+\}/)?.[0] ?? '';
    expect(floatBlock).not.toContain('bottom: -22px');
    expect(floatBlock).not.toContain('iw-float-down');
    expect(floatBlock).toContain('top:');
    expect(floatBlock).toContain('iw-float-up');
    expect(injectedCss).toContain('@keyframes iw-float-up');
  });

  it('独立严审红测 #10：牌面悬停支持本地 offsetX/offsetWidth（免受过渡/缩放偏移）且后备路径钳制 [-0.5,0.5] 并在 transitionend 失效缓存', () => {
    let injectedCss = '';
    const cssDoc = {
      getElementById: () => null,
      createElement: () => ({
        id: '',
        set textContent(v: string) {
          injectedCss = v;
        },
        get textContent() {
          return injectedCss;
        },
      }),
      head: { appendChild: () => undefined },
    };
    injectInkwickStyles(cssDoc as unknown as Document);
    expect(injectedCss).toMatch(/\.iw-card\s*>\s*\*\s*\{[^}]*pointer-events:\s*none;/);

    class HoverEl {
      readonly tagName: string;
      readonly ownerDocument: HoverDoc;
      className = '';
      textContent = '';
      disabled = false;
      type = '';
      title = '';
      innerHTML = '';
      offsetWidth = 0;
      offsetHeight = 0;
      parentElement: HoverEl | null = null;
      readonly children: HoverEl[] = [];
      readonly dataset: Record<string, string> = {};
      readonly listeners = new Map<string, ((ev: unknown) => void)[]>();
      readonly style: Record<string, string | ((k: string, v: string) => void)> = {
        setProperty: (k: string, v: string) => {
          this.style[k] = v;
        },
      };
      readonly classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = [...set].join(' ');
        },
        remove: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this.className = [...set].join(' ');
        },
        toggle: (name: string, force?: boolean) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const next = force === undefined ? !set.has(name) : force;
          if (next) set.add(name);
          else set.delete(name);
          this.className = [...set].join(' ');
          return next;
        },
        contains: (name: string) => this.className.split(/\s+/).filter(Boolean).includes(name),
      };
      getBoundingClientRect?: () => DOMRect;
      constructor(doc: HoverDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(): void {}
      appendChild(child: HoverEl): HoverEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: HoverEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: HoverEl[]): void {
        this.children.length = 0;
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        this.parentElement = null;
      }
      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      findAllByClass(cls: string, out: HoverEl[] = []): HoverEl[] {
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) c.findAllByClass(cls, out);
        return out;
      }
    }
    class HoverDoc {
      readonly head = { appendChild: () => undefined };
      readonly defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      getElementById(): unknown {
        return { id: 'inkwick-ui-styles' };
      }
      createElement(tag: string): HoverEl {
        return new HoverEl(this, tag);
      }
    }

    const doc = new HoverDoc();
    const root = new HoverEl(doc, 'div');
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: [{ id: 'hv1', element: 'ember', rank: 7, seal: 'none' }],
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.1,
        castCooldownRemaining: 0,
      });
      const cardEl = root.findAllByClass('iw-card')[0]!;
      let rectCalls = 0;
      cardEl.getBoundingClientRect = () => {
        rectCalls += 1;
        return { left: 100, top: 500, width: 80, height: 114 } as DOMRect;
      };

      // 10a. 真实浏览器本地布局坐标（offsetWidth/offsetHeight > 0）优先走 offsetX/offsetY，零 DOMRect 查询
      cardEl.offsetWidth = 80;
      cardEl.offsetHeight = 114;
      for (const fn of cardEl.listeners.get('pointermove') ?? []) {
        fn({ offsetX: 80, offsetY: 0, clientX: 9999, clientY: 9999 });
      }
      expect(rectCalls).toBe(0);
      expect(cardEl.style['--tilt-y']).toBe('7.0deg');
      expect(cardEl.style['--tilt-x']).toBe('6.0deg');

      // 10b. 后备路径（offsetWidth = 0）：越界坐标严格钳制在 [-0.5, 0.5] 且 transitionend(transform) 清缓存
      cardEl.offsetWidth = 0;
      cardEl.offsetHeight = 0;
      for (const fn of cardEl.listeners.get('pointerenter') ?? []) fn({});
      expect(rectCalls).toBe(1);
      for (const fn of cardEl.listeners.get('pointermove') ?? []) {
        fn({ clientX: 9999, clientY: -9999 });
      }
      expect(cardEl.style['--tilt-y']).toBe('7.0deg');
      expect(cardEl.style['--tilt-x']).toBe('6.0deg');
      for (const fn of cardEl.listeners.get('transitionend') ?? []) {
        fn({ propertyName: 'transform' });
      }
      for (const fn of cardEl.listeners.get('pointermove') ?? []) {
        fn({ clientX: 140, clientY: 557 });
      }
      expect(rectCalls).toBe(2);
    } finally {
      handUI.destroy();
    }
  });

  it('独立严审红测 #11：Lv.3 散牌保底 3→1 不得误判为无衰减，且 WickBarUI/HandUI 切换自定义目录引用须立即失效缓存', () => {
    // 11a. Lv.3 散牌（3×0.3→1，实际衰减 -66.7%）必须保留乱按衰减并按真实等效威能 0.333× 计算 3.3× 比值
    const lv3Hand: Card[] = [
      { id: 'l3a', element: 'ember', rank: 7, seal: 'none' },
      { id: 'l3b', element: 'frost', rank: 7, seal: 'none' },
      { id: 'l3c', element: 'thunder', rank: 3, seal: 'none' },
    ];
    const lv3Scatter = computeHandPreview(lv3Hand, [2], {
      manualLevels: {
        high_card: 3,
        pair: 1,
        two_pair: 1,
        three_of_a_kind: 1,
        flush: 1,
        straight: 1,
        full_house: 1,
        four_of_a_kind: 1,
        straight_flush: 1,
        five_of_a_kind: 1,
      },
    })!;
    expect(lv3Scatter.isHandPowerFloored).toBe(false);
    expect(lv3Scatter.betterHandHint?.handType).toBe('pair');
    expect(lv3Scatter.betterHandHint?.powerRatioVsCurrent).toBe(3.3);

    // 对照：Lv.1 裸散牌（1→1，无真实削弱）仍保持 isHandPowerFloored = true 与 1.1×
    const lv1Scatter = computeHandPreview(lv3Hand, [2], {})!;
    expect(lv1Scatter.isHandPowerFloored).toBe(true);
    expect(lv1Scatter.betterHandHint?.powerRatioVsCurrent).toBe(1.1);

    // 11b/11c. 替换 wickCatalog 引用（相同 wicks 数组与 stacks）必须立刻刷新 WickBarUI 与 HandUI
    class CatEl {
      readonly tagName: string;
      readonly ownerDocument: CatDoc;
      className = '';
      textContent = '';
      disabled = false;
      type = '';
      title = '';
      innerHTML = '';
      draggable = false;
      parentElement: CatEl | null = null;
      readonly children: CatEl[] = [];
      readonly dataset: Record<string, string> = {};
      readonly listeners = new Map<string, ((ev: unknown) => void)[]>();
      readonly style: Record<string, string | ((k: string, v: string) => void)> = {
        setProperty: (k: string, v: string) => {
          this.style[k] = v;
        },
      };
      readonly classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = [...set].join(' ');
        },
        remove: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this.className = [...set].join(' ');
        },
        toggle: (name: string, force?: boolean) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const next = force === undefined ? !set.has(name) : force;
          if (next) set.add(name);
          else set.delete(name);
          this.className = [...set].join(' ');
          return next;
        },
        contains: (name: string) => this.className.split(/\s+/).filter(Boolean).includes(name),
      };
      constructor(doc: CatDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(): void {}
      appendChild(child: CatEl): CatEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: CatEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: CatEl[]): void {
        this.children.length = 0;
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        this.parentElement = null;
      }
      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): CatEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string, out: CatEl[] = []): CatEl[] {
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) c.findAllByClass(cls, out);
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].join(' ');
      }
    }
    class CatDoc {
      readonly head = { appendChild: () => undefined };
      readonly defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      getElementById(): unknown {
        return { id: 'inkwick-ui-styles' };
      }
      createElement(tag: string): CatEl {
        return new CatEl(this, tag);
      }
    }

    const baseWick = WICKS_BY_ID.wick_remnant_ember!;
    const catV1 = {
      ...WICKS_BY_ID,
      wick_remnant_ember: {
        ...baseWick,
        name: '旧余烬',
        scoringRules: [{ phase: 'on_score' as const, addMult: 2 }],
      },
    };
    const catV2 = {
      ...WICKS_BY_ID,
      wick_remnant_ember: {
        ...baseWick,
        name: '新余烬',
        scoringRules: [{ phase: 'on_score' as const, addMult: 12 }],
      },
    };
    const sameWicks: WickState[] = [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }];

    const wbDoc = new CatDoc();
    const wbRoot = new CatEl(wbDoc, 'div');
    const wbUI = new WickBarUI();
    wbUI.mount(wbRoot as unknown as HTMLElement);
    try {
      wbUI.update({ wicks: sameWicks, wickCatalog: catV1 });
      expect(wbRoot.allText()).toContain('旧余烬');
      wbUI.update({ wicks: sameWicks, wickCatalog: catV2 });
      expect(wbRoot.allText()).toContain('新余烬');
    } finally {
      wbUI.destroy();
    }

    const hDoc = new CatDoc();
    const hRoot = new CatEl(hDoc, 'div');
    const hUI = new HandUI({ bindGlobalContextMenu: false });
    hUI.mount(hRoot as unknown as HTMLElement);
    try {
      const hCards: Card[] = [
        { id: 'hc_a', element: 'ember', rank: 6, seal: 'none' },
        { id: 'hc_b', element: 'ember', rank: 6, seal: 'none' },
      ];
      hUI.update({
        hand: hCards,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.1,
        castCooldownRemaining: 0,
        wicks: sameWicks,
        wickCatalog: catV1,
      });
      hRoot.findAllByClass('iw-card')[0]!.click();
      hRoot.findAllByClass('iw-card')[1]!.click();
      const scoreV1 = Number(hRoot.findByClass('iw-approx-score')!.textContent);
      hUI.update({
        hand: hCards,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.1,
        castCooldownRemaining: 0,
        wicks: sameWicks,
        wickCatalog: catV2,
      });
      const scoreV2 = Number(hRoot.findByClass('iw-approx-score')!.textContent);
      expect(scoreV2).toBeGreaterThan(scoreV1);
    } finally {
      hUI.destroy();
    }
  });

  it('23:12 盲测 UI 精修回归：头顶飘分避让手牌上方计分条，散牌角标显示「计分」而对子及以上显示「成牌」且同计分牌切换牌型实时刷新', () => {
    class PolishEl {
      readonly tagName: string;
      readonly ownerDocument: PolishDoc;
      className = '';
      textContent = '';
      disabled = false;
      type = '';
      title = '';
      innerHTML = '';
      clientWidth = 0;
      clientHeight = 0;
      offsetTop = 0;
      offsetWidth = 0;
      offsetHeight = 0;
      parentElement: PolishEl | null = null;
      readonly children: PolishEl[] = [];
      readonly dataset: Record<string, string> = {};
      readonly listeners = new Map<string, ((ev: unknown) => void)[]>();
      readonly style: Record<string, string | ((k: string, v: string) => void)> = {
        display: '',
        setProperty: (k: string, v: string) => {
          this.style[k] = v;
        },
      };
      readonly classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = [...set].join(' ');
        },
        remove: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          this.className = [...set].join(' ');
        },
        toggle: (name: string, force?: boolean) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const next = force === undefined ? !set.has(name) : force;
          if (next) set.add(name);
          else set.delete(name);
          this.className = [...set].join(' ');
          return next;
        },
        contains: (name: string) => this.className.split(/\s+/).filter(Boolean).includes(name),
      };
      constructor(doc: PolishDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(): void {}
      appendChild(child: PolishEl): PolishEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: PolishEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: PolishEl[]): void {
        this.children.length = 0;
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
        }
        this.parentElement = null;
      }
      addEventListener(type: string, fn: (ev: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): PolishEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string, out: PolishEl[] = []): PolishEl[] {
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) c.findAllByClass(cls, out);
        return out;
      }
    }
    class PolishDoc {
      readonly head = { appendChild: () => undefined };
      defaultView: unknown = null;
      getElementById(): unknown {
        return { id: 'inkwick-ui-styles' };
      }
      createElement(tag: string): PolishEl {
        return new PolishEl(this, tag);
      }
    }

    // 1. ScoreAnimationUI：南墙中路施放时，头顶飘分自动抬高避让 .iw-score-stage.is-above-hand；独立调用与两侧施放保持原样
    const scoreDoc = new PolishDoc();
    const scoreRoot = new PolishEl(scoreDoc, 'div');
    const scoreUI = new ScoreAnimationUI();
    scoreUI.mount(scoreRoot as unknown as HTMLElement);
    try {
      const stageEl = scoreRoot.findByClass('iw-score-stage')!;
      const floatLayer = scoreRoot.findByClass('iw-score-float-layer')!;
      floatLayer.clientWidth = 1280;
      floatLayer.clientHeight = 720;

      // 1a. 独立调用（stageEl 隐藏态）：与既有夹取完全一致（left: 1120px, top: 476px；中路南墙 top: 540px）
      scoreUI.playFloatingFinalScore(1280, { x: 1120, y: 500 });
      scoreUI.playFloatingFinalScore(240, { x: 640, y: 660 });
      const standaloneFloats = floatLayer.findAllByClass('iw-floating-final-score');
      expect(standaloneFloats[0]!.style.left).toBe('1120px');
      expect(standaloneFloats[0]!.style.top).toBe('476px');
      expect(standaloneFloats[1]!.style.left).toBe('640px');
      expect(standaloneFloats[1]!.style.top).toBe('540px');
      floatLayer.replaceChildren();

      // 1b. 通过 play('above-hand') 激活计分条（offsetTop === 0 时回退 stageHeight - 252 = 468，抬至 468 - 36 = 432px）
      const preview = computeHandPreview(
        [
          { id: 'sa1', element: 'ember', rank: 8, seal: 'none' },
          { id: 'sa2', element: 'ember', rank: 8, seal: 'none' },
        ],
        [0, 1],
      )!;
      scoreUI.play(preview.scoringResult, {
        placement: 'above-hand',
        anchor: { x: 640, y: 660 },
      });
      const avoidFallback = floatLayer.findAllByClass('iw-floating-final-score')[0]!;
      expect(avoidFallback.style.left).toBe('640px');
      expect(avoidFallback.style.top).toBe('368px');
      floatLayer.replaceChildren();

      // 1c. 若 stageEl 已测量真实 offsetTop（如 450px），精确避让至 450 - 36 = 414px；而远侧 x=1120 不受中路计分条影响
      stageEl.offsetTop = 450;
      scoreUI.playFloatingFinalScore(880, { x: 640, y: 660 });
      scoreUI.playFloatingFinalScore(880, { x: 1120, y: 660 });
      const measuredFloats = floatLayer.findAllByClass('iw-floating-final-score');
      expect(measuredFloats[0]!.style.top).toBe('414px');
      expect(measuredFloats[1]!.style.left).toBe('1120px');
      expect(measuredFloats[1]!.style.top).toBe('540px');
      floatLayer.replaceChildren();

      // 1d. clear() 隐藏计分条后，不再人为抬高飘分
      scoreUI.clear();
      scoreUI.playFloatingFinalScore(320, { x: 640, y: 660 });
      expect(floatLayer.findAllByClass('iw-floating-final-score')[0]!.style.top).toBe('540px');
    } finally {
      scoreUI.destroy();
    }

    // 2. HandUI：散牌计分角标显示「计分」，对子及以上显示「成牌」；同 scoringCardIds 从散牌变为对子时角标即时刷新
    const handDoc = new PolishDoc();
    const handRoot = new PolishEl(handDoc, 'div');
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(handRoot as unknown as HTMLElement);
    try {
      const highCardHand: Card[] = [
        { id: 'hb_1', element: 'ember', rank: 7, seal: 'none' },
        { id: 'hb_2', element: 'frost', rank: 4, seal: 'none' },
      ];
      handUI.update({
        hand: highCardHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      });

      // 仅选 1 张：散牌 -> 角标显示「计分」而非「成牌」
      handRoot.findAllByClass('iw-card')[0]!.click();
      const singleRoleTag = handRoot.findAllByClass('iw-card')[0]!.findByClass('iw-card-role-tag')!;
      expect(singleRoleTag.textContent).toBe('计分');

      // 选 2 张不同点数 + 泼墨全收（两张皆为 scoringCardIds，但牌型仍为散牌 high_card）-> 两张均显示「计分」
      handRoot.findAllByClass('iw-card')[1]!.click();
      const twoHighTags = handRoot
        .findAllByClass('iw-card')
        .map((c) => c.findByClass('iw-card-role-tag')!.textContent);
      expect(twoHighTags).toEqual(['计分', '计分']);

      // 相同 2 张卡 ID 与相同 scoringCardIds，但点数改为相同构成对子（pair）-> cardsKey 含 handType，立即刷新为「成牌」
      handUI.update({
        hand: [
          { id: 'hb_1', element: 'ember', rank: 7, seal: 'none' },
          { id: 'hb_2', element: 'frost', rank: 7, seal: 'none' },
        ],
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      });
      const pairTags = handRoot
        .findAllByClass('iw-card')
        .map((c) => c.findByClass('iw-card-role-tag')!.textContent);
      expect(pairTags).toEqual(['成牌', '成牌']);

      // 3. [P0-1 & P1-3 严审回归] HandUI 忽略滞后 thunderChainsContext，且散牌无损保底 vs 削减触底预览/动画 1:1 自洽
      const thunderHand: Card[] = [
        { id: 'th1', element: 'thunder', rank: 3, seal: 'none' },
        { id: 'th2', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'th3', element: 'ember', rank: 5, seal: 'none' },
        { id: 'th4', element: 'thunder', rank: 6, seal: 'none' },
        { id: 'th5', element: 'frost', rank: 7, seal: 'none' },
      ];
      const thunderWicks: WickState[] = [
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
      ];
      const prevStale1 = computeHandPreview(thunderHand, [0, 1, 2, 3, 4], {
        wicks: thunderWicks,
        walkerId: 'thunder_disciple',
        thunderChainsContext: 1,
      })!;
      const prevStale0 = computeHandPreview(thunderHand, [0, 1, 2, 3, 4], {
        wicks: thunderWicks,
        walkerId: 'thunder_disciple',
        thunderChainsContext: 0,
      })!;
      const prevStale10 = computeHandPreview(thunderHand, [0, 1, 2, 3, 4], {
        wicks: thunderWicks,
        walkerId: 'thunder_disciple',
        thunderChainsContext: 10,
      })!;
      expect(prevStale1.estimatedChips).toBe(prevStale0.estimatedChips);
      expect(prevStale10.estimatedChips).toBe(prevStale0.estimatedChips);

      // 散牌 Lv.1 无损保底 -> 预览「孤符保底 1×」、动画徽标「保底 1×」
      const hcLv1 = computeHandPreview([{ id: 's1', element: 'ember', rank: 7, seal: 'none' }], [0])!;
      expect(hcLv1.isHandPowerFloored).toBe(true);
      expect(hcLv1.isHandPowerPartialFloor).toBe(false);
      const lv1Step = hcLv1.scoringResult.steps.find((s) => s.sourceId === 'high_card_power')!;
      expect(formatScoreStepBadge(lv1Step).badgeText).toBe('保底 1×');

      // 散牌 Lv.2 (baseMult=2 × 0.3 -> 保底 1×) 削减触底 -> 预览「孤符力微 ×0.3（保底 1×）」、动画徽标「×0.3（保底 1×）」
      const hcLv2 = computeHandPreview([{ id: 's1', element: 'ember', rank: 7, seal: 'none' }], [0], {
        manualLevels: { high_card: 2 },
      })!;
      expect(hcLv2.isHandPowerFloored).toBe(false);
      expect(hcLv2.isHandPowerPartialFloor).toBe(true);
      const lv2Step = hcLv2.scoringResult.steps.find((s) => s.sourceId === 'high_card_power')!;
      expect(formatScoreStepBadge(lv2Step).badgeText).toBe('×0.3（保底 1×）');

      handUI.clearSelection();
      handUI.update({
        hand: [{ id: 's_lv2', element: 'ember', rank: 7, seal: 'none' }],
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        manualLevels: { high_card: 2 },
      });
      handRoot.findAllByClass('iw-card')[0]!.click();
      const powerPill = handRoot.findByClass('iw-preview-power-pill')!;
      expect(powerPill.textContent).toBe('孤符力微 ×0.3（保底 1×）');
    } finally {
      handUI.destroy();
    }
  });

  it('第一夜教学指引 computeNight1TutorialGuidance + HandUI 渲染：先引导对子 6、再引导 2-3-4-5-6 顺子、支持逆序与容错', () => {
    const deckById = new Map(createInitialDeck().map((c) => [c.id, c]));
    const curated = NIGHT1_TUTORIAL_OPENING_CARD_IDS.map((id) => deckById.get(id)!);
    const opening5 = curated.slice(0, 5); // 烬6, 霜6, 烬2, 霜3, 雷4

    // 1. 阶段 1/2：开局 5 张优先推荐对子 6（recommendedAction = 'cast'）
    const g1 = computeNight1TutorialGuidance(opening5, { pairCast: false, straightCast: false });
    expect(g1.completed).toBe(false);
    expect(g1.targetHandType).toBe('pair');
    expect(g1.recommendedAction).toBe('cast');
    expect(g1.idleTitle).toBe('初夜牌型 · 1/2');
    expect(g1.recommendedCardIds).toEqual(['card_ember_6', 'card_frost_6']);

    // 2. 打出对子后仅剩 [烬2, 霜3, 雷4]：以静态「留」标（recommendedAction = 'hold'）标注 3 张连号胚，避免误当散牌扔掉
    const partial3 = opening5.slice(2);
    const gWait = computeNight1TutorialGuidance(partial3, { pairCast: true, straightCast: false });
    expect(gWait.targetHandType).toBe('straight');
    expect(gWait.recommendedAction).toBe('hold');
    expect(gWait.idleTitle).toBe('初夜牌型 · 2/2');
    expect(gWait.recommendedCardIds).toEqual(['card_ember_2', 'card_frost_3', 'card_thunder_4']);
    expect(gWait.idleHint).toContain('先「留」着');
    expect(gWait.idleHint).toContain('再等摸 2 张');

    // 3. 摸进 影5、雷6 后：完整推荐 2-3-4-5-6 五张顺子（切换为 recommendedAction = 'cast'）
    const straight5 = [...partial3, curated[5]!, curated[6]!];
    const g2 = computeNight1TutorialGuidance(straight5, { pairCast: true, straightCast: false });
    expect(g2.targetHandType).toBe('straight');
    expect(g2.recommendedAction).toBe('cast');
    expect(g2.recommendedCardIds).toEqual([
      'card_ember_2',
      'card_frost_3',
      'card_thunder_4',
      'card_shadow_5',
      'card_thunder_6',
    ]);
    expect(g2.idleHint).toContain('2-3-4-5-6');

    // 3b. [P2-2 回归] 阶段 1 误弃拆散对子但手牌已握有完整 5 张顺子时：不死等对子，直接先引导打出顺子
    const gBrokenPairReadyStraight = computeNight1TutorialGuidance(straight5, {
      pairCast: false,
      straightCast: false,
    });
    expect(gBrokenPairReadyStraight.targetHandType).toBe('straight');
    expect(gBrokenPairReadyStraight.recommendedAction).toBe('cast');
    expect(gBrokenPairReadyStraight.idleTitle).toBe('初夜牌型 · 1/2');
    expect(gBrokenPairReadyStraight.recommendedCardIds).toEqual([
      'card_ember_2',
      'card_frost_3',
      'card_thunder_4',
      'card_shadow_5',
      'card_thunder_6',
    ]);

    // 4. 逆序容错（先打了顺子再补对子）与双达成完成态
    const gReverse = computeNight1TutorialGuidance(opening5, { pairCast: false, straightCast: true });
    expect(gReverse.targetHandType).toBe('pair');
    expect(gReverse.recommendedAction).toBe('cast');
    expect(gReverse.idleTitle).toBe('初夜牌型 · 2/2');
    expect(gReverse.straightDone).toBe(true);
    expect(gReverse.recommendedCardIds).toEqual(['card_ember_6', 'card_frost_6']);

    const gDone = computeNight1TutorialGuidance(opening5, { pairCast: true, straightCast: true });
    expect(gDone.completed).toBe(true);
    expect(gDone.targetHandType).toBeNull();
    expect(gDone.recommendedAction).toBeNull();
    expect(gDone.recommendedCardIds).toEqual([]);
    expect(gDone.idleTitle).toBe('初夜牌型已掌握');

    // 5. HandUI DOM 渲染：空选显示教学条 + 推荐牌挂「荐」角标且不收折 + 选中对子显示达成胶囊
    type Listener = (ev: Record<string, unknown>) => void;
    class TutEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      style = {
        display: '',
        transform: '',
        setProperty: () => {},
      };
      children: TutEl[] = [];
      parentElement: TutEl | null = null;
      ownerDocument: TutDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: TutDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: TutEl): TutEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: TutEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: TutEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): TutEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): TutEl[] {
        const out: TutEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class TutDoc {
      defaultView = null;
      head: TutEl;
      private byId = new Map<string, TutEl>();
      constructor() {
        this.head = new TutEl(this, 'head');
      }
      getElementById(id: string): TutEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): TutEl {
        const el = new TutEl(this, tag);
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

    const doc = new TutDoc();
    const root = new TutEl(doc, 'div');
    const handUI = new HandUI();
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: opening5,
        handLimit: 8,
        drawPileCount: 35,
        discardPileCount: 0,
        drawProgress: 0.1,
        castCooldownRemaining: 0,
        tutorialGuidance: g1,
      });

      const ribbon = root.findByClass('iw-preview-ribbon')!;
      expect(ribbon.classList.contains('is-tutorial-coach')).toBe(true);
      expect(ribbon.allText()).toContain('初夜牌型 · 1/2');
      expect(ribbon.allText()).toContain('对子 ○');
      expect(ribbon.allText()).toContain('顺子 ○');

      // 教学活跃时不收折手牌，仅两张 6 挂「荐」角标
      expect(root.findByClass('iw-hand-cards')!.classList.contains('is-idle-tucked')).toBe(false);
      const recCards = root.findAllByClass('is-tutorial-rec');
      expect(recCards.map((el) => el.dataset.cardId)).toEqual(['card_ember_6', 'card_frost_6']);
      expect(root.findAllByClass('iw-card-tutorial-pip').map((el) => el.textContent)).toEqual([
        '荐',
        '荐',
      ]);

      // 点选两张 6：切换为实时预估 + 「达成教学对子」高亮胶囊，且绝无英文枚举泄漏
      const allCards = root.findAllByClass('iw-card');
      allCards[0]!.click();
      allCards[1]!.click();
      const matchPill = root.findByClass('iw-tutorial-match-pill');
      expect(matchPill).not.toBeNull();
      expect(matchPill!.textContent).toBe('✦ 达成教学「对子」· 点击施放！');
      expect(ribbon.allText()).toContain('对子');
      expect(ribbon.allText()).not.toMatch(/\b(pair|straight|high_card)\b/);

      // [P2-1 回归] 3 张顺子胚等待摸牌：仅挂静态「留」标（.is-tutorial-hold / .is-hold），绝不挂上抬「荐」标误导乱出
      handUI.clearSelection();
      handUI.update({
        hand: partial3,
        handLimit: 8,
        drawPileCount: 35,
        discardPileCount: 2,
        drawProgress: 0.4,
        castCooldownRemaining: 0,
        tutorialGuidance: gWait,
      });
      expect(root.findAllByClass('is-tutorial-rec')).toHaveLength(0);
      expect(root.findAllByClass('is-tutorial-hold').map((el) => el.dataset.cardId)).toEqual([
        'card_ember_2',
        'card_frost_3',
        'card_thunder_4',
      ]);
      expect(root.findAllByClass('iw-card-tutorial-pip').map((el) => el.textContent)).toEqual([
        '留',
        '留',
        '留',
      ]);
      expect(root.findAllByClass('is-hold')).toHaveLength(3);
      expect(root.findByClass('iw-hand-cards')!.classList.contains('is-idle-tucked')).toBe(false);

      // 完成后：无成牌且未满手时保留温和完成态提示条且无「荐」/「留」角标
      handUI.clearSelection();
      handUI.update({
        hand: partial3,
        handLimit: 8,
        drawPileCount: 30,
        discardPileCount: 5,
        drawProgress: 0.1,
        castCooldownRemaining: 0,
        tutorialGuidance: gDone,
      });
      expect(ribbon.classList.contains('is-tutorial-done')).toBe(true);
      expect(ribbon.allText()).toContain('初夜牌型已掌握');
      expect(ribbon.allText()).toContain('对子 ✓');
      expect(ribbon.allText()).toContain('顺子 ✓');
      expect(root.findAllByClass('iw-card-tutorial-pip')).toHaveLength(0);

      // 确认注入样式表含教学样式且零 vw/vh 单位
      const styleText = doc.head.allText();
      expect(styleText).toContain('.iw-tutorial-match-pill');
      expect(styleText).toContain('.iw-card-tutorial-pip');
      expect(styleText).toContain('.iw-card-tutorial-pip.is-hold');
      expect(styleText).not.toMatch(/\d\s*(vw|vh)\b/);
    } finally {
      handUI.destroy();
    }
  });

  it('战中构筑引导与反乱按 3 项升级：deriveBuildTargetProfile + 5 枚签名芯 + 构筑失配 .is-build-miss + 真实总分差 + 空选招牌已齐 .is-build-ready/契标 + WickBarUI 单芯倾向标', () => {
    // 1. deriveBuildTargetProfile：空槽与杂家非牌型散芯返回 null；单枚元素灯芯走温和早期门派倾向兜底；单枚核心牌型/并蒂/伴弃芯及 2/3/5 门派专精优先聚合
    expect(deriveBuildTargetProfile([])).toBeNull();
    const pEmberEarly = deriveBuildTargetProfile([
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
    ])!;
    expect(pEmberEarly).not.toBeNull();
    expect(pEmberEarly.summaryBadge).toBe('烬门倾向·推两对');
    expect(pEmberEarly.targetHandTypes).toEqual(['two_pair']);
    expect(
      deriveBuildTargetProfile([{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }]),
    ).toBeNull();

    const pFlushSingle = deriveBuildTargetProfile([
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
    ])!;
    expect(pFlushSingle).not.toBeNull();
    expect(pFlushSingle.targetLabel).toBe('同元素');
    expect(pFlushSingle.targetHandTypes).toEqual(['flush', 'straight_flush']);
    expect(pFlushSingle.summaryBadge).toBe('推同素');
    expect(pFlushSingle.requiresFusion).toBe(false);
    expect(pFlushSingle.prefersCompanionDiscard).toBe(false);

    const pIceCrack = deriveBuildTargetProfile([
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ])!;
    expect(pIceCrack.targetHandTypes).toContain('flush');
    expect(pIceCrack.summaryBadge).toBe('推同素');

    const pStraightSingle = deriveBuildTargetProfile([
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
    ])!;
    expect(pStraightSingle.targetLabel).toBe('顺子');
    expect(pStraightSingle.targetHandTypes).toEqual(['straight', 'straight_flush']);
    expect(pStraightSingle.summaryBadge).toBe('推顺子');

    const pSkyBridge = deriveBuildTargetProfile([
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
    ])!;
    expect(pSkyBridge.targetLabel).toBe('顺子');

    for (const tripleWickId of ['wick_ghost_needle', 'wick_paper_mask', 'wick_boss_shears']) {
      const pTriple = deriveBuildTargetProfile([
        { id: tripleWickId, sect: 'shadow', stacks: 0 },
      ])!;
      expect(pTriple.targetLabel).toBe('三条系');
      expect(pTriple.targetHandTypes).toEqual([
        'three_of_a_kind',
        'full_house',
        'four_of_a_kind',
        'five_of_a_kind',
      ]);
      expect(pTriple.summaryBadge).toBe('推三条系');
    }

    const pTwin = deriveBuildTargetProfile([
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
    ])!;
    expect(pTwin.requiresFusion).toBe(true);
    expect(pTwin.targetHandTypes).toContain('two_pair');

    const pDual = deriveBuildTargetProfile([
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ])!;
    expect(pDual.requiresFusion).toBe(true);
    expect(pDual.targetHandTypes).toContain('two_pair');

    const pAshKiln = deriveBuildTargetProfile([
      { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
    ])!;
    expect(pAshKiln.prefersCompanionDiscard).toBe(true);
    expect(pAshKiln.summaryBadge).toBe('推伴弃换牌');

    const pDoubleEcho = deriveBuildTargetProfile([
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    ])!;
    expect(pDoubleEcho.targetHandTypes).toEqual(['two_pair', 'full_house']);

    const pTwoThunder = deriveBuildTargetProfile([
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
    ])!;
    expect(pTwoThunder.summaryBadge).toBe('雷门推顺子');
    expect(pTwoThunder.targetLabel).toBe('顺子');

    // 2. 补齐的 5 枚签名灯芯：仅在真实触发牌型专精时点亮 buildSynergyLabels，不在散牌/普通对子误亮
    const signatureTestHand: readonly Card[] = [
      { id: 'sg_s2a', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'sg_s2b', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'sg_s2c', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'sg_f5a', element: 'frost', rank: 5, seal: 'none' },
      { id: 'sg_f5b', element: 'frost', rank: 5, seal: 'none' },
      { id: 'sg_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'sg_f9', element: 'frost', rank: 9, seal: 'none' },
      { id: 'sg_f10', element: 'frost', rank: 10, seal: 'none' },
    ];
    // 冰裂：霜散牌/对子不误亮，霜同素精确亮「冰裂」
    expect(
      computeHandPreview(signatureTestHand, [3], {
        wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
      })!.buildSynergyLabels,
    ).toEqual([]);
    expect(
      computeHandPreview(signatureTestHand, [3, 4, 5, 6, 7], {
        wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
      })!.buildSynergyLabels.some((s) => s.includes('冰裂')),
    ).toBe(true);

    // 暗针/纸面具/剪灯煞：单张影2或对子不误亮（即使剪灯煞在奇数夜触发 ×1.4），三条精确亮专精标签
    for (const tripleId of ['wick_ghost_needle', 'wick_paper_mask', 'wick_boss_shears']) {
      const singleRes = computeHandPreview(signatureTestHand, [0], {
        wicks: [{ id: tripleId, sect: 'shadow', stacks: 0 }],
        nightNumber: 1,
      })!;
      expect(singleRes.buildSynergyLabels).toEqual([]);
      const tripleRes = computeHandPreview(signatureTestHand, [0, 1, 2], {
        wicks: [{ id: tripleId, sect: 'shadow', stacks: 0 }],
        nightNumber: 1,
      })!;
      expect(tripleRes.buildSynergyLabels.length).toBeGreaterThanOrEqual(1);
    }

    // 双响：两对触发连放 +1 签名协同
    const doubleEchoTwoPair = computeHandPreview(signatureTestHand, [0, 1, 3, 4], {
      wicks: [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
    })!;
    expect(doubleEchoTwoPair.buildSynergyLabels.some((s) => s.includes('双响'))).toBe(true);

    // 3. 构筑失配（isBuildMismatch）+ 真实预估总分差（scoreRatioVsCurrent）+ 不反向降级守卫
    const thunderStraightWicks: readonly WickState[] = [
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
    ];
    const thunderPairVsStraightHand: readonly Card[] = [
      { id: 'tp_t4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'tp_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'tp_t5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'tp_f6', element: 'frost', rank: 6, seal: 'none' },
      { id: 'tp_s7', element: 'shadow', rank: 7, seal: 'cinnabar' },
    ];
    // 雷顺子构筑只选了普通对子 4+4，而手牌有 4-5-6-7 雷顺子 -> 必须标出 isBuildMismatch 与真实分差
    const pairMismatch = computeHandPreview(thunderPairVsStraightHand, [0, 1], {
      wicks: thunderStraightWicks,
    })!;
    expect(pairMismatch.handType).toBe('pair');
    expect(pairMismatch.isBuildMismatch).toBe(true);
    expect(pairMismatch.buildTargetSummary).toBe('顺子');
    expect(pairMismatch.betterHandHint).not.toBeNull();
    expect(pairMismatch.betterHandHint!.handType).toBe('straight');
    expect(pairMismatch.betterHandHint!.estimatedBestScore).toBeGreaterThan(
      pairMismatch.estimatedScore,
    );
    expect(pairMismatch.betterHandHint!.scoreRatioVsCurrent).toBeGreaterThanOrEqual(1.5);

    // 若手牌根本凑不出顺子（仅一对+杂牌），不误报构筑失配
    const noStraightHand: readonly Card[] = [
      { id: 'ns_t4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'ns_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'ns_f9', element: 'frost', rank: 9, seal: 'none' },
      { id: 'ns_s1', element: 'shadow', rank: 1, seal: 'none' },
    ];
    const pairNoAlternative = computeHandPreview(noStraightHand, [0, 1], {
      wicks: thunderStraightWicks,
    })!;
    expect(pairNoAlternative.isBuildMismatch).toBe(false);
    expect(pairNoAlternative.betterHandHint).toBeNull();

    // 若已选出的非目标大牌（如高点四条）得分已高于单芯同素，绝不反向劝降
    const fourKindVsWeakFlushHand: readonly Card[] = [
      { id: 'fk_e10a', element: 'ember', rank: 10, seal: 'none' },
      { id: 'fk_f10b', element: 'frost', rank: 10, seal: 'none' },
      { id: 'fk_t10c', element: 'thunder', rank: 10, seal: 'none' },
      { id: 'fk_s10d', element: 'shadow', rank: 10, seal: 'none' },
      { id: 'fk_f1', element: 'frost', rank: 1, seal: 'none' },
      { id: 'fk_f2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'fk_f3', element: 'frost', rank: 3, seal: 'none' },
    ];
    const fourKindPreview = computeHandPreview(fourKindVsWeakFlushHand, [0, 1, 2, 3], {
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
      manualLevels: { four_of_a_kind: 4 },
    })!;
    expect(fourKindPreview.isBuildMismatch).toBe(false);
    expect(fourKindPreview.betterHandHint).toBeNull();

    // 4. computeBuildReadyHandCue：主力大牌已齐检测（绝不把普通对子当大牌；支持单芯/门派/并蒂融合）
    expect(computeBuildReadyHandCue(thunderPairVsStraightHand, [])).toBeNull();
    expect(computeBuildReadyHandCue(noStraightHand, thunderStraightWicks)).toBeNull();

    const readyStraight = computeBuildReadyHandCue(
      thunderPairVsStraightHand,
      thunderStraightWicks,
    )!;
    expect(readyStraight).not.toBeNull();
    expect(readyStraight.buildBadge).toBe('雷门推顺子');
    expect(readyStraight.handType).toBe('straight');
    expect(readyStraight.handName).toBe('顺子');
    expect(readyStraight.recommendedCardIds).toHaveLength(4);
    expect(readyStraight.recommendedCardIds).toContain('tp_t4');

    const readySingleFlush = computeBuildReadyHandCue(signatureTestHand, [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
    ])!;
    expect(readySingleFlush).not.toBeNull();
    expect(readySingleFlush.buildBadge).toBe('推同素');
    expect(readySingleFlush.handType).toBe('flush');
    expect(readySingleFlush.handName).toBe('同元素');

    const dualEfWick: readonly WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ];
    const wrongFusionTwoPair: readonly Card[] = [
      { id: 'wf_t5a', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'wf_t5b', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'wf_s8a', element: 'shadow', rank: 8, seal: 'none' },
      { id: 'wf_s8b', element: 'shadow', rank: 8, seal: 'none' },
    ];
    expect(computeBuildReadyHandCue(wrongFusionTwoPair, dualEfWick)).toBeNull();

    const rightFusionTwoPair: readonly Card[] = [
      { id: 'rf_e5a', element: 'ember', rank: 5, seal: 'none' },
      { id: 'rf_e5b', element: 'ember', rank: 5, seal: 'none' },
      { id: 'rf_f8a', element: 'frost', rank: 8, seal: 'none' },
      { id: 'rf_f8b', element: 'frost', rank: 8, seal: 'none' },
    ];
    const readyFusion = computeBuildReadyHandCue(rightFusionTwoPair, dualEfWick)!;
    expect(readyFusion).not.toBeNull();
    expect(readyFusion.handType).toBe('two_pair');
    expect(readyFusion.fusionName).toBe('蒸汽爆');

    // 5. DOM 闭环验证：HandUI（.is-build-ready + 静态「契」标 + 蜡封不冲突 + 严格让位 tutorialGuidance + .is-build-miss + <1.5× 回退）与 WickBarUI（单芯「构筑倾向 · 推顺子」）
    type Listener = (ev: Record<string, unknown>) => void;
    class UxEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', transform: '', setProperty: () => {} };
      children: UxEl[] = [];
      parentElement: UxEl | null = null;
      ownerDocument: UxDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: UxDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: UxEl): UxEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: UxEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: UxEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      blur(): void {}
      findByClass(cls: string): UxEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): UxEl[] {
        const out: UxEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class UxDoc {
      defaultView = null;
      head: UxEl;
      private byId = new Map<string, UxEl>();
      constructor() {
        this.head = new UxEl(this, 'head');
      }
      getElementById(id: string): UxEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): UxEl {
        const el = new UxEl(this, tag);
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

    const doc = new UxDoc();

    // 5a. WickBarUI：单枚步雷诀未满 2 门派共鸣 -> 显示「构筑倾向 · 推顺子」；补齐 2 雷后切换为正式门派共鸣不再重复显示单芯倾向
    const wbRoot = new UxEl(doc, 'div');
    const wb = new WickBarUI();
    wb.mount(wbRoot as unknown as HTMLElement);
    try {
      wb.update({ wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }] });
      const leanPill = wbRoot.findByClass('iw-sect-build-lean');
      expect(leanPill).not.toBeNull();
      expect(leanPill!.allText()).toContain('构筑倾向 · 推顺子');

      wb.update({ wicks: thunderStraightWicks });
      expect(wbRoot.findByClass('iw-sect-build-lean')).toBeNull();
      expect(wbRoot.findAllByClass('iw-sect-specialty').map((e) => e.textContent)).toEqual([
        '推顺子',
      ]);

      wb.update({ wicks: [{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }] });
      expect(wbRoot.findByClass('iw-sect-build-lean')).toBeNull();
    } finally {
      wb.destroy();
    }

    // 5b. HandUI：空选招牌大牌已齐 (.is-build-ready + 静态「契」标) + 严格让位教学 + 构筑失配 (.is-build-miss) + <1.5× 回退
    const hRoot = new UxEl(doc, 'div');
    const handUI = new HandUI();
    handUI.mount(hRoot as unknown as HTMLElement);
    try {
      handUI.update({
        hand: thunderPairVsStraightHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: thunderStraightWicks,
      });

      const ribbon = hRoot.findByClass('iw-preview-ribbon')!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.classList.contains('is-empty')).toBe(false);
      expect(ribbon.allText()).toContain('雷门推顺子');
      expect(ribbon.allText()).toMatch(/手牌已齐【顺子】\s*≈\s*[\d,]+\s*·\s*点选带「契」标符牌施放/);

      // 4 张顺子牌全部挂「契」标；带朱砂蜡封的 tp_s7 顶部保留蜡封、右下角挂「契」标互不遮挡
      const buildPips = hRoot.findAllByClass('iw-card-build-pip');
      expect(buildPips).toHaveLength(4);
      expect(buildPips.every((el) => el.textContent === '契')).toBe(true);
      const sealedCard = hRoot
        .findAllByClass('iw-card')
        .find((el) => el.dataset.cardId === 'tp_s7')!;
      expect(sealedCard.findByClass('iw-card-seal')).not.toBeNull();
      expect(sealedCard.findByClass('iw-card-bottom')!.findByClass('iw-card-build-pip')).not.toBeNull();

      // 严格让位第一夜教学：只要传入 tutorialGuidance（哪怕 completed），绝不渲染 .is-build-ready 与「契」标
      const tut = computeNight1TutorialGuidance(thunderPairVsStraightHand, {
        pairCast: false,
        straightCast: false,
      });
      handUI.update({
        hand: thunderPairVsStraightHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: thunderStraightWicks,
        tutorialGuidance: tut,
      });
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
      expect(ribbon.classList.contains('is-tutorial-coach')).toBe(true);
      expect(hRoot.findAllByClass('iw-card-build-pip')).toHaveLength(0);

      // 关闭教学并点选 4+4 对子 -> 切入 .is-build-miss 并展示未吃【顺子】构筑 + 真实预估总分差
      handUI.update({
        hand: thunderPairVsStraightHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: thunderStraightWicks,
      });
      const cards = hRoot.findAllByClass('iw-card');
      cards[0]!.click();
      cards[1]!.click();
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
      expect(ribbon.classList.contains('is-build-miss')).toBe(true);
      expect(ribbon.classList.contains('is-mash-warn')).toBe(false);
      // 偏构筑选 4+4 对子时，其余 3 张未选中的顺子候选牌（5/6/7）同步标「契」并给出「改选「顺子」」按钮
      expect(hRoot.findAllByClass('iw-card-build-pip')).toHaveLength(3);
      expect(hRoot.findByClass('iw-preview-swap-btn')?.textContent).toBe('改选「顺子」');
      expect(hRoot.findByClass('iw-preview-hint-pill')!.textContent).toBe(
        `未吃【顺子】构筑 · 可凑「顺子」≈${pairMismatch.betterHandHint!.estimatedBestScore}（${pairMismatch.betterHandHint!.scoreRatioVsCurrent}×分）`,
      );
      expect(hRoot.findByClass('iw-cast-btn-sub')!.textContent).toBe(
        `未吃构筑·凑顺子 ${pairMismatch.betterHandHint!.scoreRatioVsCurrent}×`,
      );

      // 带蜡封牌的构筑「契」标绝不被蜡封印章吞掉（落入右下角 bottomRow）
      const sealedDualHand: readonly Card[] = [
        { id: 'sd_e6_gold', element: 'ember', rank: 6, seal: 'gold_wax' },
        { id: 'sd_e6', element: 'ember', rank: 6, seal: 'none' },
        { id: 'sd_f8', element: 'frost', rank: 8, seal: 'none' },
        { id: 'sd_e8', element: 'ember', rank: 8, seal: 'cinnabar' },
        { id: 'sd_f2', element: 'frost', rank: 2, seal: 'none' },
      ];
      handUI.clearSelection();
      handUI.update({
        hand: sealedDualHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      });
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.allText()).toContain('并蒂推两对/融合');
      // 4 张两对（含 2 张带金蜡/朱砂蜡封牌）必须全部挂出「契」标！
      expect(hRoot.findAllByClass('iw-card-build-pip')).toHaveLength(4);

      // [终审 P1 回归 + Night 2-3 修复] 双响普通对子 +5倍 兜底规则绝不可误亮金色「✦ 契合」，同时因双响真实正向触发不再误报灰底「未吃构筑」
      const doubleEchoWicks: readonly WickState[] = [
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ];
      const plainPairVsTwoPairHand: readonly Card[] = [
        { id: 'de_e6a', element: 'ember', rank: 6, seal: 'none' },
        { id: 'de_e6b', element: 'ember', rank: 6, seal: 'none' },
        { id: 'de_f8a', element: 'frost', rank: 8, seal: 'none' },
        { id: 'de_f8b', element: 'frost', rank: 8, seal: 'none' },
      ];
      const plainPairEcho = computeHandPreview(plainPairVsTwoPairHand, [0, 1], {
        wicks: doubleEchoWicks,
      })!;
      expect(plainPairEcho.handType).toBe('pair');
      expect(plainPairEcho.buildSynergyLabels).toEqual([]);
      expect(plainPairEcho.isBuildMismatch).toBe(false);
      expect(plainPairEcho.triggeredWickSummary).toBe('双响 +5倍');

      const twoPairEcho = computeHandPreview(plainPairVsTwoPairHand, [0, 1, 2, 3], {
        wicks: doubleEchoWicks,
      })!;
      expect(twoPairEcho.handType).toBe('two_pair');
      expect(twoPairEcho.buildSynergyLabels.length).toBeGreaterThanOrEqual(1);
      expect(twoPairEcho.isBuildMismatch).toBe(false);

      // 5 芯并蒂/融合成型构筑点选普通非融合对子 [烬6, 烬6] 时，即使余烬+双响触发也绝不误豁免，仍准确触发构筑失配警示指向两对
      const dualPairMiss = computeHandPreview(plainPairVsTwoPairHand, [0, 1], {
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      })!;
      expect(dualPairMiss.buildSynergyLabels).toEqual([]);
      expect(dualPairMiss.isBuildMismatch).toBe(true);
      expect(dualPairMiss.betterHandHint?.handType).toBe('two_pair');

      // 确认无英文枚举泄漏
      expect(hRoot.allText()).not.toMatch(
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|misc)\b/i,
      );

      // 真实分差 < 1.5× 时平稳回退至威能文案（如 Lv.6 散牌 vs Lv.1 对子）
      const fallbackHand: readonly Card[] = [
        { id: 'fb_e10', element: 'ember', rank: 10, seal: 'none' },
        { id: 'fb_f2', element: 'frost', rank: 2, seal: 'none' },
        { id: 'fb_t2', element: 'thunder', rank: 2, seal: 'none' },
      ];
      handUI.clearSelection();
      handUI.update({
        hand: fallbackHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [],
        manualLevels: { high_card: 6, pair: 1 },
      });
      // [N1-FEEL-1] 无灯芯空选含对子 2+2 时走轻量 empty_starter 展示「首夜推荐」
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.allText()).toContain('首夜推荐');
      expect(ribbon.allText()).toContain('对子');
      hRoot.findAllByClass('iw-card')[0]!.click();
      const fbPreview = computeHandPreview(fallbackHand, [0], {
        manualLevels: { high_card: 6, pair: 1 },
      })!;
      expect(fbPreview.betterHandHint!.scoreRatioVsCurrent).toBeLessThan(1.5);
      expect(hRoot.findByClass('iw-preview-hint-pill')!.textContent).toBe(
        `可凑「对子」威能 ${fbPreview.betterHandHint!.powerRatioVsCurrent}×`,
      );

      // 样式护栏：全部新增选择器到位、零 vw/vh、零红橙描边或外发光
      const css = doc.head.allText();
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
      for (const sel of [
        '.iw-preview-ribbon.is-build-miss',
        '.iw-preview-ribbon.is-build-ready',
        '.iw-card-build-pip',
        '.iw-sect-pill.iw-sect-build-lean',
        '.iw-manual-core-tag',
      ]) {
        expect(css).toContain(sel);
      }
      const missRule = css.match(/\.iw-preview-ribbon\.is-build-miss\s*\{[^}]*\}/)?.[0] ?? '';
      const readyRule = css.match(/\.iw-preview-ribbon\.is-build-ready\s*\{[^}]*\}/)?.[0] ?? '';
      const pipRule = css.match(/\.iw-card-build-pip\s*\{[^}]*\}/)?.[0] ?? '';
      for (const rule of [missRule, readyRule, pipRule]) {
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
    } finally {
      handUI.destroy();
    }
  });

  it('独立严审红测 [P1-6 & P2-5]：初夜三张 6 已凑对子时隐藏第 3 张「荐」标、三条/两对亦达成对子教学、带多余弃牌提醒，以及满层灯芯显示「满」', () => {
    const deckById = new Map(createInitialDeck().map((c) => [c.id, c]));
    const sevenHand = NIGHT1_TUTORIAL_OPENING_CARD_IDS.slice(0, 7).map((id) => deckById.get(id)!);
    // sevenHand = [烬6, 霜6, 烬2, 霜3, 雷4, 影5, 雷6]（含三张 6）

    type Listener = (ev: Record<string, unknown>) => void;
    class AuditEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', transform: '', setProperty: () => {} };
      children: AuditEl[] = [];
      parentElement: AuditEl | null = null;
      ownerDocument: AuditDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: AuditDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: AuditEl): AuditEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: AuditEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: AuditEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): AuditEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): AuditEl[] {
        const out: AuditEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class AuditDoc {
      defaultView = null;
      head: AuditEl;
      private byId = new Map<string, AuditEl>();
      constructor() {
        this.head = new AuditEl(this, 'head');
      }
      getElementById(id: string): AuditEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): AuditEl {
        const el = new AuditEl(this, tag);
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

    const doc = new AuditDoc();
    const root = new AuditEl(doc, 'div');
    const handUI = new HandUI();
    handUI.mount(root as unknown as HTMLElement);
    try {
      const g1 = computeNight1TutorialGuidance(sevenHand, { pairCast: false, straightCast: false });
      handUI.update({
        hand: sevenHand,
        handLimit: 8,
        drawPileCount: 33,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        tutorialGuidance: g1,
      });

      // [P1-6 陷阱 A] 选中 烬6(idx 0) + 雷6(idx 6) 构成合法对子后，未选中的 霜6(idx 1) 绝不可继续挂「荐」标诱骗多点！
      const cards = root.findAllByClass('iw-card');
      cards[0]!.click();
      cards[6]!.click();
      expect(root.findByClass('iw-tutorial-match-pill')).not.toBeNull();
      expect(root.findAllByClass('iw-card-tutorial-pip')).toHaveLength(0);
      expect(root.findAllByClass('is-tutorial-rec')).toHaveLength(0);

      // [P1-6 陷阱 B] 再点 霜6 凑成「三条」，仍视为达成同点成牌教学目标（亮达成胶囊）
      root.findAllByClass('iw-card')[1]!.click();
      expect(root.findByClass('iw-tutorial-match-pill')!.textContent).toContain('达成教学');

      // [P1-6 陷阱 C] 选 烬6 + 霜6 + 烬2（多带 1 张顺子胚弃牌），达成胶囊顺带提醒可取消多余弃牌
      handUI.clearSelection();
      const cards2 = root.findAllByClass('iw-card');
      cards2[0]!.click();
      cards2[1]!.click();
      cards2[2]!.click();
      expect(root.findByClass('iw-tutorial-match-pill')!.textContent).toContain('多余弃牌');
    } finally {
      handUI.destroy();
    }

    // [P2-5] WickBarUI：盘龙电灯（每层 +12 筹，上限 +600 = 50 层满）达 50 / 65 层时徽章明确标注「满」
    const wickRoot = new AuditEl(doc, 'div');
    const wickBar = new WickBarUI();
    wickBar.mount(wickRoot as unknown as HTMLElement);
    try {
      wickBar.update({
        wicks: [
          { id: 'wick_coil_lantern', sect: 'thunder', stacks: 65 },
          { id: 'wick_gleaner', sect: 'misc', stacks: 12 },
        ],
      });
      const badges = wickRoot.findAllByClass('iw-wick-stack-badge').map((b) => b.textContent);
      expect(badges[0]).toContain('满');
      expect(badges[1]).toBe('×12');
    } finally {
      wickBar.destroy();
    }
  });

  it('成牌爆发四流派几何水墨纹章：resolveCastBurstVisualSpec + renderCastBurstEmblemSvg + ScoreAnimationUI 精准区分色形并在 clear/destroy 清理', () => {
    const makeBreakdown = (patch: Partial<ScoreBreakdown>): ScoreBreakdown => ({
      handType: 'pair',
      playedCardIds: ['c1', 'c2'],
      scoringCardIds: ['c1', 'c2'],
      baseChips: 16,
      baseMult: 2,
      finalChips: 64,
      finalMult: 12,
      finalScore: 768,
      primaryElement: 'ember',
      fusionType: null,
      steps: [],
      retriggerCount: 0,
      shatteredCardIds: [],
      returnedCardIds: [],
      bonusDrawCount: 0,
      inkDropDelta: 0,
      ...patch,
    });

    // 1. 四大主构筑 + 烬伴弃 + 单甩散牌抑制全部分流至不同颜色与几何形态
    const thunderSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'straight',
        playedCardIds: ['t3', 't4', 't5', 't6', 't7'],
        scoringCardIds: ['t3', 't4', 't5', 't6', 't7'],
        primaryElement: 'thunder',
        retriggerCount: 1,
      }),
      [{ id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 }],
    );
    expect(thunderSpec.kind).toBe('thunder_straight');
    expect(thunderSpec.shape).toBe('lightning_sigil_ring');
    expect(thunderSpec.intensity).toBe(3);
    expect(thunderSpec.emblemLabel).toBe('雷门 · 惊雷顺 ×2');

    // 1b. 纯 5 雷顺子流即便 5 张顺子顺带凑出 2烬+2霜 融合，仍须保持雷门锯齿雷环，不被并蒂莲环劫持
    const thunderAccidentalFusionSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'straight',
        playedCardIds: ['e3', 'e4', 'f5', 'f6', 't7'],
        scoringCardIds: ['e3', 'e4', 'f5', 'f6', 't7'],
        primaryElement: 'ember',
        fusionType: 'ember_frost',
        retriggerCount: 1,
      }),
      [
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
        { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      ],
    );
    expect(thunderAccidentalFusionSpec.kind).toBe('thunder_straight');
    expect(thunderAccidentalFusionSpec.shape).toBe('lightning_sigil_ring');
    expect(thunderAccidentalFusionSpec.emblemLabel).toBe('雷门 · 惊雷顺 ×2');

    const frostSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'flush',
        playedCardIds: ['f1', 'f2', 'f3', 'f4', 'f5'],
        scoringCardIds: ['f1', 'f2', 'f3', 'f4', 'f5'],
        primaryElement: 'frost',
      }),
      [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
    );
    expect(frostSpec.kind).toBe('frost_flush');
    expect(frostSpec.shape).toBe('frost_crystal_hex');
    expect(frostSpec.intensity).toBe(3);
    expect(frostSpec.emblemLabel).toBe('霜门 · 永冬同素');

    const shadowSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'full_house',
        playedCardIds: ['s2a', 's2b', 's2c', 's3a', 's3b'],
        scoringCardIds: ['s2a', 's2b', 's2c', 's3a', 's3b'],
        primaryElement: 'shadow',
      }),
      [{ id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 }],
    );
    expect(shadowSpec.kind).toBe('shadow_heavy');
    expect(shadowSpec.shape).toBe('shadow_crescent_cross');
    expect(shadowSpec.intensity).toBe(3);
    expect(shadowSpec.emblemLabel).toBe('影门 · 葫芦');

    const fusionSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'two_pair',
        playedCardIds: ['e5', 'f5', 'e8', 'f8'],
        scoringCardIds: ['e5', 'f5', 'e8', 'f8'],
        primaryElement: 'ember',
        fusionType: 'ember_frost',
        retriggerCount: 1,
      }),
      [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
    );
    expect(fusionSpec.kind).toBe('dual_fusion');
    expect(fusionSpec.shape).toBe('dual_lotus_ring');
    expect(fusionSpec.intensity).toBe(3);
    expect(fusionSpec.emblemLabel).toBe('并蒂 · 蒸汽爆 ×2');
    expect(fusionSpec.primaryColor).not.toBe(fusionSpec.secondaryColor);

    const emberCompSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'high_card',
        playedCardIds: ['e9', 'f2', 't3', 's4'],
        scoringCardIds: ['e9'],
        primaryElement: 'ember',
      }),
    );
    expect(emberCompSpec.kind).toBe('ember_companion');
    expect(emberCompSpec.shape).toBe('ember_flame_halo');
    expect(emberCompSpec.emblemLabel).toBe('烬门 · 孤烛祭牌');

    const mashSpec = resolveCastBurstVisualSpec(
      makeBreakdown({
        handType: 'high_card',
        playedCardIds: ['t9'],
        scoringCardIds: ['t9'],
        primaryElement: 'thunder',
      }),
    );
    expect(mashSpec.kind).toBe('element_standard');
    expect(mashSpec.shape).toBe('ink_ripple');
    expect(mashSpec.intensity).toBe(0);
    expect(mashSpec.emblemLabel).toBe('');

    // 四大主流派几何形状与主色两两互异
    const fourSpecs = [thunderSpec, frostSpec, shadowSpec, fusionSpec];
    expect(new Set(fourSpecs.map((s) => s.shape)).size).toBe(4);
    expect(new Set(fourSpecs.map((s) => s.primaryColor)).size).toBe(4);
    for (const s of [...fourSpecs, emberCompSpec, mashSpec]) {
      expect(s.emblemLabel).not.toMatch(/[a-z_]{3,}/i);
      const svg = renderCastBurstEmblemSvg(s.shape, s.primaryColor, s.secondaryColor, s.sizePx);
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox="0 0 240 240"');
      expect(svg).not.toMatch(/\d+(vw|vh)/);
    }

    // 2. ScoreAnimationUI 挂载与清理验证（复用轻量化 DOM 桩）
    class BurstMockEl {
      readonly tagName: string;
      className = '';
      textContent = '';
      innerHTML = '';
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = {
        setProperty(k: string, v: string) {
          this[k] = v;
        },
      };
      clientWidth = 1280;
      clientHeight = 720;
      offsetTop = 0;
      offsetWidth = 0;
      children: BurstMockEl[] = [];
      parentNode: BurstMockEl | null = null;
      readonly ownerDocument: BurstMockDoc;
      constructor(doc: BurstMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      readonly classList = {
        add: (...names: string[]) => {
          const cur = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) cur.add(n);
          this.className = Array.from(cur).join(' ');
        },
        remove: (...names: string[]) => {
          const rm = new Set(names);
          this.className = this.className
            .split(/\s+/)
            .filter((x) => x && !rm.has(x))
            .join(' ');
        },
        contains: (name: string) => this.className.split(/\s+/).includes(name),
      };
      appendChild(child: BurstMockEl): BurstMockEl {
        child.parentNode = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: BurstMockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: BurstMockEl[]): void {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        this.append(...nodes);
      }
      remove(): void {
        if (!this.parentNode) return;
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
      }
      findAllByClass(cls: string): BurstMockEl[] {
        const out: BurstMockEl[] = [];
        const walk = (n: BurstMockEl) => {
          if (n.classList.contains(cls)) out.push(n);
          for (const c of n.children) walk(c);
        };
        walk(this);
        return out;
      }
    }
    class BurstMockDoc {
      readonly defaultView = null;
      readonly head = new BurstMockEl(this, 'head');
      readonly documentElement = new BurstMockEl(this, 'html');
      getElementById(): null {
        return null;
      }
      createElement(tag: string): BurstMockEl {
        return new BurstMockEl(this, tag);
      }
    }

    const doc = new BurstMockDoc();
    const root = new BurstMockEl(doc, 'div');
    const scoreUI = new ScoreAnimationUI();
    scoreUI.mount(root as unknown as HTMLElement);
    try {
      scoreUI.play(
        makeBreakdown({
          handType: 'two_pair',
          playedCardIds: ['e5', 'f5', 'e8', 'f8'],
          scoringCardIds: ['e5', 'f5', 'e8', 'f8'],
          primaryElement: 'ember',
          fusionType: 'ember_frost',
          finalScore: 52_800,
          retriggerCount: 1,
        }),
        {
          placement: 'above-hand',
          anchor: { x: 640, y: 340 },
          equippedWicks: [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
        },
      );
      const bursts = root.findAllByClass('iw-cast-burst-emblem');
      expect(bursts).toHaveLength(1);
      expect(bursts[0]!.classList.contains('is-kind-dual_fusion')).toBe(true);
      expect(bursts[0]!.classList.contains('is-shape-dual_lotus_ring')).toBe(true);
      const badgeEls = bursts[0]!.findAllByClass('iw-cast-burst-badge');
      expect(badgeEls).toHaveLength(1);
      expect(badgeEls[0]!.children[1]!.textContent).toBe('并蒂 · 蒸汽爆 ×2');

      // clear() 立刻移除残留爆发纹章
      scoreUI.clear();
      expect(root.findAllByClass('iw-cast-burst-emblem')).toHaveLength(0);

      // 单张散牌乱按不挂流派印签徽章
      scoreUI.play(
        makeBreakdown({
          handType: 'high_card',
          playedCardIds: ['t9'],
          scoringCardIds: ['t9'],
          primaryElement: 'thunder',
          finalScore: 12,
        }),
        { placement: 'above-hand', anchor: { x: 640, y: 340 } },
      );
      const mashBursts = root.findAllByClass('iw-cast-burst-emblem');
      expect(mashBursts).toHaveLength(1);
      expect(mashBursts[0]!.classList.contains('is-intensity-0')).toBe(true);
      expect(mashBursts[0]!.findAllByClass('iw-cast-burst-badge')).toHaveLength(0);

      // badge-only 模式（实机 Phaser Canvas 共存防同心重影）：高阶成牌仅弹印签不挂大 SVG 环；1张散牌不弹任何 DOM
      scoreUI.clear();
      scoreUI.play(
        makeBreakdown({
          handType: 'two_pair',
          playedCardIds: ['e5', 'f5', 'e8', 'f8'],
          scoringCardIds: ['e5', 'f5', 'e8', 'f8'],
          primaryElement: 'ember',
          fusionType: 'ember_frost',
          finalScore: 52_800,
          retriggerCount: 1,
        }),
        {
          placement: 'above-hand',
          anchor: { x: 640, y: 340 },
          burstEmblemMode: 'badge-only',
          equippedWicks: [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
        },
      );
      const badgeOnlyBursts = root.findAllByClass('iw-cast-burst-emblem');
      expect(badgeOnlyBursts).toHaveLength(1);
      expect(badgeOnlyBursts[0]!.classList.contains('is-badge-only')).toBe(true);
      expect(badgeOnlyBursts[0]!.findAllByClass('iw-cast-burst-svg-wrap')).toHaveLength(0);
      expect(badgeOnlyBursts[0]!.findAllByClass('iw-cast-burst-badge')).toHaveLength(1);

      scoreUI.clear();
      scoreUI.play(
        makeBreakdown({
          handType: 'high_card',
          playedCardIds: ['t9'],
          scoringCardIds: ['t9'],
          primaryElement: 'thunder',
          finalScore: 12,
        }),
        { placement: 'above-hand', anchor: { x: 640, y: 340 }, burstEmblemMode: 'badge-only' },
      );
      expect(root.findAllByClass('iw-cast-burst-emblem')).toHaveLength(0);

      // none 模式：完全静默不生成纹章
      scoreUI.play(
        makeBreakdown({
          handType: 'flush',
          playedCardIds: ['f1', 'f2', 'f3', 'f4', 'f5'],
          scoringCardIds: ['f1', 'f2', 'f3', 'f4', 'f5'],
          primaryElement: 'frost',
          finalScore: 99_000,
        }),
        { placement: 'above-hand', anchor: { x: 640, y: 340 }, burstEmblemMode: 'none' },
      );
      expect(root.findAllByClass('iw-cast-burst-emblem')).toHaveLength(0);
    } finally {
      scoreUI.destroy();
    }
    expect(root.findAllByClass('iw-cast-burst-emblem')).toHaveLength(0);
  });

  it('Track B Night 2–3：deriveWickPreviewStates 聚合/负向/未触发/被动 + formatScoreStepBadge 负向色调 + 1芯早期构筑桥接 + 混合芯零误报未吃构筑 + InkwickCombatOverlay 自动联动', () => {
    // 1. deriveWickPreviewStates：空选返回 null
    const baseWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ];
    expect(deriveWickPreviewStates(baseWicks, null)).toBeNull();

    // 1a. 正向聚合（寒砚 2张霜牌 +28+28=+56筹）+ 负向净效（逆纸 2张偶数牌 -5-5=-10筹 -> nerf_mult）+ 被动/事件灯芯
    const frostEvenPairHand: readonly Card[] = [
      { id: 'fe_f4a', element: 'frost', rank: 4, seal: 'none' },
      { id: 'fe_f4b', element: 'frost', rank: 4, seal: 'none' },
      { id: 'fe_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'fe_t9', element: 'thunder', rank: 9, seal: 'none' },
    ];
    const frostPairPreview = computeHandPreview(frostEvenPairHand, [0, 1], { wicks: baseWicks })!;
    const frostStates = deriveWickPreviewStates(baseWicks, frostPairPreview)!;
    expect(frostStates).toHaveLength(4);
    expect(frostStates[0]).toEqual({
      slotIndex: 0,
      wickId: 'wick_winter_ink',
      status: 'will_trigger',
      badgeText: '+56筹',
      tone: 'chips',
    });
    expect(frostStates[1]).toEqual({
      slotIndex: 1,
      wickId: 'wick_reverse_paper',
      status: 'will_trigger',
      badgeText: '-10筹',
      tone: 'nerf_mult',
    });
    expect(frostStates[2]).toEqual({
      slotIndex: 2,
      wickId: 'wick_night_peddler',
      status: 'passive_or_event',
      badgeText: '夜市折扣',
      tone: 'muted',
    });
    expect(frostStates[3]).toEqual({
      slotIndex: 3,
      wickId: 'wick_shadow_follow',
      status: 'passive_or_event',
      badgeText: '暴击回影',
      tone: 'muted',
    });

    // 1b. 未触发条件（余烬遇霜对 / 藏霜袖手无留霜 / 夜行未冲刺 / 疾风符6牌手牌 / 拾遗0层）
    const unmetWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
    ];
    const sixCardNoHeldFrostHand: readonly Card[] = [
      { id: 'u_f4a', element: 'frost', rank: 4, seal: 'none' },
      { id: 'u_f4b', element: 'frost', rank: 4, seal: 'none' },
      { id: 'u_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'u_e6', element: 'ember', rank: 6, seal: 'none' },
      { id: 'u_t8', element: 'thunder', rank: 8, seal: 'none' },
      { id: 'u_s9', element: 'shadow', rank: 9, seal: 'none' },
    ];
    const unmetPreview = computeHandPreview(sixCardNoHeldFrostHand, [0, 1], {
      wicks: unmetWicks,
      dashesRecently: 0,
    })!;
    const unmetStates = deriveWickPreviewStates(unmetWicks, unmetPreview)!;
    expect(unmetStates.map((s) => [s.status, s.badgeText, s.tone])).toEqual([
      ['condition_unmet', '需含烬成牌', 'muted'],
      ['condition_unmet', '需留霜在手', 'muted'],
      ['condition_unmet', '需冲刺后', 'muted'],
      ['condition_unmet', '需手牌≤4', 'muted'],
      ['condition_unmet', '0层待叠', 'muted'],
    ]);

    // 1c. 全量 40 枚灯芯逐一校验：零英文枚举泄漏
    for (const def of Object.values(WICKS_BY_ID)) {
      const w: readonly WickState[] = [
        { id: def.id, sect: def.sect, secondarySect: def.secondarySect, stacks: 0 },
      ];
      const pv = computeHandPreview(sixCardNoHeldFrostHand, [0, 1], { wicks: w })!;
      const st = deriveWickPreviewStates(w, pv)!;
      expect(st).toHaveLength(1);
      expect(st[0]!.badgeText.length).toBeGreaterThan(0);
      expect(st[0]!.badgeText).not.toMatch(/[a-zA-Z_]{3,}/);
    }

    // 2. formatScoreStepBadge：负向 chipsDelta / multDelta 严归 nerf_mult
    expect(
      formatScoreStepBadge({
        sourceType: 'wick',
        sourceId: 'wick_reverse_paper',
        label: '逆纸',
        chipsDelta: -5,
        chipsAfter: 19,
        multAfter: 2,
      }),
    ).toEqual({ badgeText: '-5筹', tone: 'nerf_mult' });
    expect(
      formatScoreStepBadge({
        sourceType: 'wick',
        sourceId: 'custom_debuff',
        label: '减益',
        multDelta: -2,
        chipsAfter: 19,
        multAfter: 1,
      }),
    ).toEqual({ badgeText: '-2倍', tone: 'nerf_mult' });

    // 3. 1-Wick 早期构筑桥接（寒砚/藏霜袖/雷鸣/余烬/朱砂炉/影随不再返回 null；2门派与显式芯优先级不变；杂家仍返回 null）
    const winterProfile = deriveBuildTargetProfile([
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
    ])!;
    expect(winterProfile.summaryBadge).toBe('霜门倾向·推同素');
    expect(winterProfile.targetHandTypes).toContain('flush');

    const roarProfile = deriveBuildTargetProfile([
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ])!;
    expect(roarProfile.summaryBadge).toBe('雷门倾向·推顺子');
    expect(roarProfile.targetHandTypes).toContain('straight');

    const furnaceProfile = deriveBuildTargetProfile([
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
    ])!;
    expect(furnaceProfile.summaryBadge).toBe('烬门倾向·推两对');
    expect(furnaceProfile.targetHandTypes).toContain('two_pair');

    const shadowFollowProfile = deriveBuildTargetProfile([
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ])!;
    expect(shadowFollowProfile.summaryBadge).toBe('影门倾向·推三条');
    expect(shadowFollowProfile.targetHandTypes).toContain('three_of_a_kind');
    expect(shadowFollowProfile.targetHandTypes).toContain('full_house');

    // 2同门派与显式牌型芯完全保持既有输出
    expect(
      deriveBuildTargetProfile([
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ])!.summaryBadge,
    ).toBe('霜门推同素');
    expect(
      deriveBuildTargetProfile([{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }])!
        .summaryBadge,
    ).toBe('推顺子');
    expect(
      deriveBuildTargetProfile([{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }]),
    ).toBeNull();

    // 4. 混合型灯芯 & 1芯正向触发零误报「未吃构筑」+ triggeredWickSummary
    // 4a. 惊蛰铃 on 雷对子（手中另有顺子）
    const bellHand: readonly Card[] = [
      { id: 'b_t4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'b_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'b_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'b_s6', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'b_t7', element: 'thunder', rank: 7, seal: 'none' },
      { id: 'b_e8', element: 'ember', rank: 8, seal: 'none' },
    ];
    const bellPreview = computeHandPreview(bellHand, [0, 1], {
      wicks: [{ id: 'wick_copper_bell', sect: 'thunder', stacks: 0 }],
    })!;
    expect(bellPreview.isBuildMismatch).toBe(false);
    expect(bellPreview.triggeredWickSummary).toBe('惊蛰铃 +3倍');

    // 4b. 冰裂 on 霜对子（手中另有 5 张霜同素）
    const iceHand: readonly Card[] = [
      { id: 'i_f5a', element: 'frost', rank: 5, seal: 'none' },
      { id: 'i_f5b', element: 'frost', rank: 5, seal: 'none' },
      { id: 'i_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'i_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'i_f9', element: 'frost', rank: 9, seal: 'none' },
      { id: 'i_e5', element: 'ember', rank: 5, seal: 'none' },
    ];
    const icePreview = computeHandPreview(iceHand, [0, 1], {
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    })!;
    expect(icePreview.isBuildMismatch).toBe(false);
    expect(icePreview.triggeredWickSummary).toBe('冰裂 冻伤×1.5');

    // 4c. 纸面具 on 影对子 & 暗针 on 2点对子（手中另有三条）
    const shadowPairHand: readonly Card[] = [
      { id: 'sp_s2a', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'sp_s2b', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'sp_s2c', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'sp_e9', element: 'ember', rank: 9, seal: 'none' },
    ];
    const maskPreview = computeHandPreview(shadowPairHand, [0, 1], {
      wicks: [{ id: 'wick_paper_mask', sect: 'shadow', stacks: 0 }],
    })!;
    expect(maskPreview.isBuildMismatch).toBe(false);
    expect(maskPreview.triggeredWickSummary).toBe('纸面具 +28筹');

    const needlePreview = computeHandPreview(shadowPairHand, [0, 1], {
      wicks: [{ id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 }],
    })!;
    expect(needlePreview.isBuildMismatch).toBe(false);
    expect(needlePreview.triggeredWickSummary).toBe('暗针 +6倍');

    // 4d. 1芯寒砚 on 霜对子不误报，但选纯烬对子（手握5张霜同素）仍精准提示未吃构筑
    const winterFrostPair = computeHandPreview(iceHand, [0, 1], {
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    })!;
    expect(winterFrostPair.isBuildMismatch).toBe(false);
    expect(winterFrostPair.triggeredWickSummary).toBe('寒砚 +56筹');

    const iceEmberMismatchHand: readonly Card[] = [
      { id: 'im_e3a', element: 'ember', rank: 3, seal: 'none' },
      { id: 'im_e3b', element: 'ember', rank: 3, seal: 'none' },
      ...iceHand.slice(0, 5),
    ];
    const winterEmberMismatch = computeHandPreview(iceEmberMismatchHand, [0, 1], {
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    })!;
    expect(winterEmberMismatch.isBuildMismatch).toBe(true);
    expect(winterEmberMismatch.triggeredWickSummary).toBeNull();

    // 4e. 多芯正向触发摘要（余烬 +8倍 + 寒砚 +56筹 -> 余烬 +8倍 等2枚）
    const dualTriggerHand: readonly Card[] = [
      { id: 'dt_e6a', element: 'ember', rank: 6, seal: 'none' },
      { id: 'dt_e6b', element: 'ember', rank: 6, seal: 'none' },
      { id: 'dt_f8a', element: 'frost', rank: 8, seal: 'none' },
      { id: 'dt_f8b', element: 'frost', rank: 8, seal: 'none' },
    ];
    const dualTriggerPreview = computeHandPreview(dualTriggerHand, [0, 1, 2, 3], {
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    })!;
    expect(dualTriggerPreview.triggeredWickSummary).toBe('余烬 +8倍 等2枚');

    // 5. InkwickCombatOverlay 自动零侵入联动 + HandUI 法术/融合标签与内联灯芯胶囊 + WickBarUI 负向脉冲 + CSS 红线验证
    type EvFn = (ev: Record<string, unknown>) => void;
    class OverlayEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      offsetWidth = 80;
      offsetHeight = 70;
      clientWidth = 1280;
      clientHeight = 720;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', transform: '', setProperty: () => {} };
      children: OverlayEl[] = [];
      parentElement: OverlayEl | null = null;
      ownerDocument: OverlayDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, EvFn[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: OverlayDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: OverlayEl): OverlayEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: OverlayEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: OverlayEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      }
      addEventListener(type: string, fn: EvFn): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      blur(): void {}
      findByClass(cls: string): OverlayEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): OverlayEl[] {
        const out: OverlayEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class OverlayDoc {
      private nextTimerId = 1;
      readonly scheduledTimers = new Map<number, () => void>();
      defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => {},
        removeEventListener: () => {},
        setTimeout: (fn: () => void) => {
          const id = this.nextTimerId++;
          this.scheduledTimers.set(id, fn);
          return id;
        },
        clearTimeout: (id: number) => {
          this.scheduledTimers.delete(id);
        },
      };
      head: OverlayEl;
      private byId = new Map<string, OverlayEl>();
      constructor() {
        this.head = new OverlayEl(this, 'head');
      }
      flushTimers(): void {
        const entries = [...this.scheduledTimers.entries()];
        for (const [id, fn] of entries) {
          if (this.scheduledTimers.delete(id)) {
            fn();
          }
        }
      }
      getElementById(id: string): OverlayEl | null {
        return this.byId.get(id) ?? null;
      }
      querySelector(): null {
        return null;
      }
      createElement(tag: string): OverlayEl {
        const el = new OverlayEl(this, tag);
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

    const doc = new OverlayDoc();
    const mountEl = new OverlayEl(doc, 'div');
    const overlay = new InkwickCombatOverlay({ showCornerHud: false });
    overlay.mount(mountEl as unknown as HTMLElement);
    try {
      const overlayWicks: readonly WickState[] = [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      ];
      const overlayHand: readonly Card[] = [
        { id: 'ov_f4a', element: 'frost', rank: 4, seal: 'none' },
        { id: 'ov_f4b', element: 'frost', rank: 4, seal: 'none' },
        { id: 'ov_e6a', element: 'ember', rank: 6, seal: 'none' },
        { id: 'ov_e6b', element: 'ember', rank: 6, seal: 'none' },
      ];

      overlay.update({
        hud: {
          hp: 100,
          maxHp: 100,
          inkDrops: 40,
          night: 2,
          remainingSeconds: 35,
          dashCharges: 2,
          walkerId: 'lantern_bearer',
        },
        wickBar: { wicks: overlayWicks },
        hand: {
          hand: overlayHand,
          handLimit: 8,
          drawPileCount: 24,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
          dashesRecently: 0,
        },
      });

      // 空选态：顶部 5 槽静默无角标
      expect(mountEl.findAllByClass('iw-wick-preview-pill')).toHaveLength(0);
      expect(mountEl.findAllByClass('is-preview-hit')).toHaveLength(0);

      // 点选 霜4 + 霜4：顶部 4 槽实时亮起对应预览角标，底部预览条展示单元素关键字「冻结」与内联灯芯胶囊「✦ 灯芯 · 寒砚 +56筹」
      const cards = mountEl.findAllByClass('iw-card');
      cards[0]!.click();
      cards[1]!.click();

      const slots = mountEl.findAllByClass('iw-wick-slot');
      expect(slots[0]!.classList.contains('is-preview-hit')).toBe(true);
      expect(slots[0]!.findByClass('iw-wick-preview-pill')!.textContent).toBe('+56筹');
      expect(slots[0]!.findByClass('iw-wick-preview-pill')!.classList.contains('tone-chips')).toBe(
        true,
      );

      expect(slots[1]!.classList.contains('is-preview-nerf')).toBe(true);
      expect(slots[1]!.findByClass('iw-wick-preview-pill')!.textContent).toBe('-10筹');
      expect(
        slots[1]!.findByClass('iw-wick-preview-pill')!.classList.contains('tone-nerf_mult'),
      ).toBe(true);

      expect(slots[2]!.classList.contains('is-preview-passive')).toBe(true);
      expect(slots[2]!.findByClass('iw-wick-preview-pill')!.textContent).toBe('夜市折扣');

      expect(slots[3]!.classList.contains('is-preview-unmet')).toBe(true);
      expect(slots[3]!.findByClass('iw-wick-preview-pill')!.textContent).toBe('需冲刺后');

      const spellBadge = mountEl.findByClass('iw-spell-badge')!;
      expect(spellBadge.title.length).toBeGreaterThan(0);
      expect(spellBadge.findByClass('iw-spell-effect-tag')!.textContent).toBe('冻结');
      expect(mountEl.findByClass('iw-preview-wick-pill')!.textContent).toBe('✦ 灯芯 · 寒砚 +56筹');

      // 继续点选 烬6 + 烬6 凑成 2+2 融合两对（蒸汽爆）：法术胶囊显示「×1.3伤」
      mountEl.findAllByClass('iw-card')[2]!.click();
      mountEl.findAllByClass('iw-card')[3]!.click();
      expect(mountEl.findByClass('iw-spell-effect-tag')!.textContent).toBe('×1.3伤');

      // 清空选牌后顶部预览角标立即全部收起
      overlay.hand.clearSelection();
      expect(mountEl.findAllByClass('is-preview-hit')).toHaveLength(0);
      expect(mountEl.findAllByClass('is-preview-nerf')).toHaveLength(0);
      expect(mountEl.findAllByClass('is-preview-unmet')).toHaveLength(0);
      expect(mountEl.findAllByClass('is-preview-passive')).toHaveLength(0);
      for (const pill of mountEl.findAllByClass('iw-wick-preview-pill')) {
        expect(pill.style.display).toBe('none');
      }

      // WickBarUI.pulseSlot 负向色调（逆纸 -5筹）走墨灰 .is-pulsing-nerf 与 .iw-wick-pulse-float.is-nerf，绝不走喜庆金光 .is-pulsing
      overlay.wickBar.pulseSlot(1, '-5筹', 'nerf_mult');
      expect(slots[1]!.classList.contains('is-pulsing-nerf')).toBe(true);
      expect(slots[1]!.classList.contains('is-pulsing')).toBe(false);
      expect(slots[1]!.findByClass('iw-wick-pulse-float')!.classList.contains('is-nerf')).toBe(
        true,
      );

      // InkwickCombatOverlay.playScoreBreakdown 同步把 frame.tone ('nerf_mult') 透传给 wickBar.pulseSlot
      const pulseSpy = vi.spyOn(overlay.wickBar, 'pulseSlot');
      overlay.playScoreBreakdown({
        handType: 'pair',
        playedCardIds: ['ov_f4a', 'ov_f4b'],
        scoringCardIds: ['ov_f4a', 'ov_f4b'],
        baseChips: 16,
        baseMult: 2,
        finalChips: 19,
        finalMult: 2,
        finalScore: 38,
        primaryElement: 'frost',
        fusionType: null,
        steps: [
          {
            sourceType: 'wick',
            sourceId: 'wick_reverse_paper',
            label: '逆纸',
            chipsDelta: -5,
            chipsAfter: 19,
            multAfter: 2,
          },
        ],
        retriggerCount: 0,
        shatteredCardIds: [],
        returnedCardIds: [],
        bonusDrawCount: 0,
        inkDropDelta: 0,
      });
      doc.flushTimers();
      expect(pulseSpy).toHaveBeenCalledWith(1, '-5筹', 'nerf_mult');
      pulseSpy.mockRestore();

      // 样式与安全红线校验
      const css = doc.head.allText();
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
      for (const sel of [
        '.iw-wick-preview-pill',
        '.iw-wick-slot.is-pulsing-nerf',
        '.iw-wick-pulse-float.is-nerf',
        '.iw-spell-effect-tag',
        '.iw-preview-wick-pill',
        '.iw-card.is-selected .iw-burn-gauge',
        '.iw-hand-dock.is-threat-occluded .iw-card.is-burning-soon',
        '.iw-deck-services.is-n1-deferred',
      ]) {
        expect(css).toContain(sel);
      }
      const guideHintRule = css.match(/\.iw-shop-guide-hint\s*\{[^}]*\}/)?.[0] ?? '';
      expect(guideHintRule).toContain('white-space: normal');
      expect(guideHintRule).not.toContain('text-overflow: ellipsis');
      const burnSelRule = css.match(/\.iw-card\.is-selected \.iw-burn-gauge\s*\{[^}]*\}/)?.[0] ?? '';
      expect(burnSelRule).toContain('bottom: -18px');
      expect(burnSelRule).not.toContain('top: 2px');
      for (const safeRuleSel of [
        /\.iw-wick-slot\.is-filled\.is-preview-hit\s*\{[^}]*\}/,
        /\.iw-wick-slot\.is-filled\.is-preview-nerf\s*\{[^}]*\}/,
        /\.iw-wick-slot\.is-pulsing-nerf\s*\{[^}]*\}/,
        /\.iw-preview-wick-pill\s*\{[^}]*\}/,
      ]) {
        const matchedRule = css.match(safeRuleSel)?.[0] ?? '';
        expect(matchedRule.length).toBeGreaterThan(0);
        expect(matchedRule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
    } finally {
      overlay.destroy();
    }
  });

  it('审计回归 [P1-1/P1-2/P2]：多芯成型构筑恢复完整 isBuildMismatch 守卫，且未触发缘由精准定位真正缺失项', () => {
    // 1. [P1-1] 5 霜同素成型构筑选普通霜对子（寒砚触发 +56筹）仍必须亮 isBuildMismatch，不因单芯豁免放行中后期构筑
    const fiveFrostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
    ];
    const fiveFrostHand: readonly Card[] = [
      { id: 'ff_f2a', element: 'frost', rank: 2, seal: 'none' },
      { id: 'ff_f2b', element: 'frost', rank: 2, seal: 'none' },
      { id: 'ff_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'ff_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'ff_f9', element: 'frost', rank: 9, seal: 'none' },
    ];
    const frostPairMiss = computeHandPreview(fiveFrostHand, [0, 1], { wicks: fiveFrostWicks })!;
    expect(frostPairMiss.handType).toBe('pair');
    expect(frostPairMiss.isBuildMismatch).toBe(true);
    expect(frostPairMiss.betterHandHint?.handType).toBe('flush');

    // 2. [P1-2] 余烬单甩 [9烬]、疾风符 3 张手牌单甩、夜行冲刺后单甩、断弦清手单甩，全部精准指出「需成牌≥2 / 需冲刺成牌≥2」而非误报已满足条件
    const emberSingleHand: readonly Card[] = [
      { id: 'au_e9', element: 'ember', rank: 9, seal: 'none' },
      { id: 'au_f4', element: 'frost', rank: 4, seal: 'none' },
      { id: 'au_t7', element: 'thunder', rank: 7, seal: 'none' },
    ];
    const auditWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const singleEmberPreview = computeHandPreview(emberSingleHand, [0], {
      wicks: auditWicks,
      dashesRecently: 1,
    })!;
    const singleStates = deriveWickPreviewStates(auditWicks, singleEmberPreview)!;
    expect(singleStates[0]!.badgeText).toBe('需成牌≥2');
    expect(singleStates[1]!.badgeText).toBe('需成牌≥2');
    expect(singleStates[2]!.badgeText).toBe('需冲刺成牌≥2');
    expect(singleStates[3]!.badgeText).toBe('需含霜/同素');

    // 断弦单甩清手（1 张手牌选 1 张）-> 精准提示「需成牌≥2」
    const snapOnlyHand: readonly Card[] = [{ id: 'au_s8', element: 'shadow', rank: 8, seal: 'none' }];
    const snapWicks: readonly WickState[] = [{ id: 'wick_snapped_string', sect: 'ember', stacks: 0 }];
    const snapPreview = computeHandPreview(snapOnlyHand, [0], { wicks: snapWicks })!;
    expect(deriveWickPreviewStates(snapWicks, snapPreview)![0]!.badgeText).toBe('需成牌≥2');

    // 3. [P2-1 & P2-3] 朱砂炉在无烬牌牌组出对子时可达「牌组无烬牌」；雷鸣在 [4霜, 4雷] 霜系法术对子时精准提示「需雷系法术」
    const frostThunderPair: readonly Card[] = [
      { id: 'au_f4p', element: 'frost', rank: 4, seal: 'none' },
      { id: 'au_t4p', element: 'thunder', rank: 4, seal: 'none' },
    ];
    const p2Wicks: readonly WickState[] = [
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const p2Preview = computeHandPreview(frostThunderPair, [0, 1], {
      wicks: p2Wicks,
      deckCards: frostThunderPair,
    })!;
    const p2States = deriveWickPreviewStates(p2Wicks, p2Preview)!;
    expect(p2States[0]!.badgeText).toBe('牌组无烬牌');
    expect(p2States[1]!.badgeText).toBe('需雷系法术');
  });

  it('构筑听牌闭环：computeBuildNearReadyCue 精准覆盖 4 套流派（含断桥雪/卡张/跳顺/2+2 严校验），并与 estimatedScore / breaksNearReadyDraw 联动', () => {
    // 1. 霜门同素：4 霜差 1 听牌；凑齐 5 霜后听牌归 null 且 BuildReadyHandCue 输出真实 estimatedScore
    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostNearHand: readonly Card[] = [
      { id: 'nr_f2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'nr_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'nr_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'nr_f9', element: 'frost', rank: 9, seal: 'none' },
      { id: 'nr_e3', element: 'ember', rank: 3, seal: 'none' },
      { id: 'nr_t8', element: 'thunder', rank: 8, seal: 'none' },
    ];
    const frostNear = computeBuildNearReadyCue(frostNearHand, frostWicks)!;
    expect(frostNear).not.toBeNull();
    expect(frostNear.targetHandName).toBe('同元素');
    expect(frostNear.missingSummary).toBe('差 1 张霜牌凑【同元素】');
    expect(frostNear.holdCardIds).toEqual(['nr_f2', 'nr_f5', 'nr_f7', 'nr_f9']);

    // 乱按误点霜牌 -> 触发 breaksNearReadyDraw，且保留 4 张核心牌 ID；改点纯杂牌 -> 不报警且仍保留「留」标
    const breakPreview = computeHandPreview(frostNearHand, [0], { wicks: frostWicks })!;
    expect(breakPreview.breaksNearReadyDraw).toBe('同元素');
    expect(breakPreview.nearReadyHoldCardIds).toEqual(['nr_f2', 'nr_f5', 'nr_f7', 'nr_f9']);

    const safeCyclePreview = computeHandPreview(frostNearHand, [4, 5], { wicks: frostWicks })!;
    expect(safeCyclePreview.breaksNearReadyDraw).toBeNull();
    expect(safeCyclePreview.nearReadyHoldCardIds).toEqual(['nr_f2', 'nr_f5', 'nr_f7', 'nr_f9']);

    // 断桥雪（flushMinCards=4）+ 雷门混搭：3 张任意元素（如烬）即可同素听牌，不被雷门 boundElement 误封
    const mixedBridgeWicks: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const ember3Hand: readonly Card[] = [
      { id: 'mb_e1', element: 'ember', rank: 1, seal: 'none' },
      { id: 'mb_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'mb_e8', element: 'ember', rank: 8, seal: 'none' },
      { id: 'mb_s10', element: 'shadow', rank: 10, seal: 'none' },
    ];
    const bridgeNear = computeBuildNearReadyCue(ember3Hand, mixedBridgeWicks)!;
    expect(bridgeNear).not.toBeNull();
    expect(bridgeNear.targetHandName).toBe('同元素');
    expect(bridgeNear.missingSummary).toBe('差 1 张烬牌凑【同元素】');
    expect(bridgeNear.holdCardIds).toEqual(['mb_e1', 'mb_e4', 'mb_e8']);

    // 凑齐 5 霜 -> computeBuildNearReadyCue 返回 null，computeBuildReadyHandCue(..., previewCtx) 返回与实算一致的 estimatedScore
    const frostReadyHand: readonly Card[] = [
      ...frostNearHand.slice(0, 4),
      { id: 'nr_f10', element: 'frost', rank: 10, seal: 'none' },
      frostNearHand[4]!,
    ];
    expect(computeBuildNearReadyCue(frostReadyHand, frostWicks)).toBeNull();
    const readyNoBonus = computeBuildReadyHandCue(frostReadyHand, frostWicks, undefined, undefined, {
      wicks: frostWicks,
      allHandBaseMultBonus: 0,
    })!;
    const readyWithBonus = computeBuildReadyHandCue(frostReadyHand, frostWicks, undefined, undefined, {
      wicks: frostWicks,
      allHandBaseMultBonus: 4,
    })!;
    const directPreview = computeHandPreview(frostReadyHand, [0, 1, 2, 3, 4], {
      wicks: frostWicks,
      allHandBaseMultBonus: 4,
    })!;
    expect(readyNoBonus.estimatedScore).toBeGreaterThan(0);
    expect(readyWithBonus.estimatedScore).toBe(directPreview.estimatedScore);
    expect(readyWithBonus.estimatedScore!).toBeGreaterThan(readyNoBonus.estimatedScore!);

    // 满手 5 霜却乱选 1 张散牌 -> betterHandHint.recommendedCardIds 指向 5 张霜牌
    const mashInReady = computeHandPreview(frostReadyHand, [5], { wicks: frostWicks })!;
    expect(mashInReady.betterHandHint?.handType).toBe('flush');
    expect(mashInReady.betterHandHint?.recommendedCardIds).toEqual([
      'nr_f2',
      'nr_f5',
      'nr_f7',
      'nr_f9',
      'nr_f10',
    ]);

    // 2. 雷门顺子：两头听 + 卡张听 + 跳电弧（straightMaxGap=1）
    const thunderWicks: readonly WickState[] = [
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const gutshotHand: readonly Card[] = [
      { id: 'st_2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'st_3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'st_5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'st_6', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'st_10', element: 'ember', rank: 10, seal: 'none' },
    ];
    const gutshotNear = computeBuildNearReadyCue(gutshotHand, thunderWicks)!;
    expect(gutshotNear).not.toBeNull();
    expect(gutshotNear.targetHandName).toBe('顺子');
    expect(gutshotNear.holdCardIds).toEqual(['st_2', 'st_3', 'st_5', 'st_6']);

    const jumpWicks: readonly WickState[] = [
      ...thunderWicks,
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
    ];
    const jumpNearHand: readonly Card[] = [
      { id: 'jp_1', element: 'thunder', rank: 1, seal: 'none' },
      { id: 'jp_3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'jp_5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'jp_9', element: 'shadow', rank: 9, seal: 'none' },
    ];
    const jumpNear = computeBuildNearReadyCue(jumpNearHand, jumpWicks)!;
    expect(jumpNear).not.toBeNull();
    expect(jumpNear.holdCardIds).toEqual(['jp_1', 'jp_3', 'jp_5', 'jp_9']);

    // 差 2 张的伪听牌 [1, 2, 5, 8]（跳顺最大跨度 2，需补 3/4 与 6/7 两张）必须返回 null
    const jumpTooFarHand: readonly Card[] = [
      { id: 'jf_1', element: 'thunder', rank: 1, seal: 'none' },
      { id: 'jf_2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'jf_5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'jf_8', element: 'shadow', rank: 8, seal: 'none' },
    ];
    expect(computeBuildNearReadyCue(jumpTooFarHand, jumpWicks)).toBeNull();

    // 3. 影门三条：手里已有对子 7 差 1 张同点凑三条
    const shadowWicks: readonly WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
    ];
    const tripsNearHand: readonly Card[] = [
      { id: 'tr_s7', element: 'shadow', rank: 7, seal: 'none' },
      { id: 'tr_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'tr_f2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'tr_t9', element: 'thunder', rank: 9, seal: 'none' },
    ];
    const tripsNear = computeBuildNearReadyCue(tripsNearHand, shadowWicks)!;
    expect(tripsNear).not.toBeNull();
    expect(tripsNear.targetHandName).toBe('三条');
    expect(tripsNear.missingSummary).toBe('差 1 张「7点」凑【三条】');
    expect(tripsNear.holdCardIds).toEqual(['tr_s7', 'tr_e7']);

    // 4. 并蒂融合（并蒂·冰火盏）：严格校验 2+2 互补牌，拒绝不可达混色伪听牌，兼容非融合两对
    const steamWicks: readonly WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ];
    const steamNearHand: readonly Card[] = [
      { id: 'du_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'du_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'du_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'du_s2', element: 'shadow', rank: 2, seal: 'none' },
    ];
    const steamNear = computeBuildNearReadyCue(steamNearHand, steamWicks)!;
    expect(steamNear).not.toBeNull();
    expect(steamNear.targetHandName).toBe('两对·蒸汽爆');
    expect(steamNear.missingSummary).toBe('差 1 张「烬8」凑【两对·蒸汽爆】');
    expect(steamNear.holdCardIds).toEqual(['du_e5', 'du_f5', 'du_f8']);

    // 伪阳性回归：[烬5, 雷5, 霜8, 影2] 补任意 1 张 8 都不可能构成 2烬+2霜，必须返回 null
    const impossibleFusionHand: readonly Card[] = [
      { id: 'im_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'im_t5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'im_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'im_s2', element: 'shadow', rank: 2, seal: 'none' },
    ];
    expect(computeBuildNearReadyCue(impossibleFusionHand, steamWicks)).toBeNull();

    // 非融合两对 [烬5, 霜5, 霜8, 雷8]：仍可识别 [烬5, 霜5, 霜8] 差 1 张烬8 凑两对·蒸汽爆
    const twoPairNearFusionHand: readonly Card[] = [
      { id: 'tp_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'tp_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'tp_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'tp_t8', element: 'thunder', rank: 8, seal: 'none' },
    ];
    const twoPairNear = computeBuildNearReadyCue(twoPairNearFusionHand, steamWicks)!;
    expect(twoPairNear).not.toBeNull();
    expect(twoPairNear.targetHandName).toBe('两对·蒸汽爆');
    expect(twoPairNear.holdCardIds).toEqual(['tp_e5', 'tp_f5', 'tp_f8']);

    // 5. [审计 P0 回归] 听牌态下全 4 套构筑（含杂对子）绝不被普通对子拦截 breaksNearReadyDraw 或反向诱导拆听牌
    // 5a. 影门三条：选杂牌 f2 -> betterHandHint=null & 保留 7 对「留」标；选核心 s7 -> breaksNearReadyDraw='三条'
    const tripsCycle = computeHandPreview(tripsNearHand, [2], { wicks: shadowWicks })!;
    expect(tripsCycle.betterHandHint).toBeNull();
    expect(tripsCycle.breaksNearReadyDraw).toBeNull();
    expect(tripsCycle.nearReadyHoldCardIds).toEqual(['tr_s7', 'tr_e7']);
    const tripsBreak = computeHandPreview(tripsNearHand, [0], { wicks: shadowWicks })!;
    expect(tripsBreak.betterHandHint).toBeNull();
    expect(tripsBreak.breaksNearReadyDraw).toBe('三条');

    // 5b. 并蒂 2+2 融合（单对 + 双非融合对）：选杂牌不诱导拆牌，选核心牌精准报拆散「两对·蒸汽爆」
    const steamCycle = computeHandPreview(steamNearHand, [3], { wicks: steamWicks })!;
    expect(steamCycle.betterHandHint).toBeNull();
    expect(steamCycle.breaksNearReadyDraw).toBeNull();
    expect(steamCycle.nearReadyHoldCardIds).toEqual(['du_e5', 'du_f5', 'du_f8']);
    const steamBreak = computeHandPreview(steamNearHand, [2], { wicks: steamWicks })!;
    expect(steamBreak.betterHandHint).toBeNull();
    expect(steamBreak.breaksNearReadyDraw).toBe('两对·蒸汽爆');
    const twoPairBreak = computeHandPreview(twoPairNearFusionHand, [2], { wicks: steamWicks })!;
    expect(twoPairBreak.betterHandHint).toBeNull();
    expect(twoPairBreak.breaksNearReadyDraw).toBe('两对·蒸汽爆');

    // 5c. 霜同素 6 张实战手牌含杂对子 [f5, e5]：选杂牌保留 4 霜「留」标，误选 f2 精准报拆散「同元素」
    const frostWithOffPair: readonly Card[] = [
      { id: 'fp_f2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'fp_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'fp_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'fp_f9', element: 'frost', rank: 9, seal: 'none' },
      { id: 'fp_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'fp_t8', element: 'thunder', rank: 8, seal: 'none' },
    ];
    const frostOffPairCycle = computeHandPreview(frostWithOffPair, [5], { wicks: frostWicks })!;
    expect(frostOffPairCycle.betterHandHint).toBeNull();
    expect(frostOffPairCycle.breaksNearReadyDraw).toBeNull();
    expect(frostOffPairCycle.nearReadyHoldCardIds).toEqual(['fp_f2', 'fp_f5', 'fp_f7', 'fp_f9']);
    const frostOffPairBreak = computeHandPreview(frostWithOffPair, [0], { wicks: frostWicks })!;
    expect(frostOffPairBreak.betterHandHint).toBeNull();
    expect(frostOffPairBreak.breaksNearReadyDraw).toBe('同元素');

    // 5d. 雷顺子 6 张实战手牌含杂对子 [t2, e2]：误选核心 t2 精准报拆散「顺子」
    const thunderWithOffPair: readonly Card[] = [
      { id: 'tp_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'tp_f3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'tp_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'tp_s6', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'tp_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'tp_s10', element: 'shadow', rank: 10, seal: 'none' },
    ];
    const thunderOffPairBreak = computeHandPreview(thunderWithOffPair, [0], { wicks: thunderWicks })!;
    expect(thunderOffPairBreak.betterHandHint).toBeNull();
    expect(thunderOffPairBreak.breaksNearReadyDraw).toBe('顺子');

    // 6. [审计 P1 & P2-2 回归] 顺子/三条按规则隔离 boundElement + 已齐非绑定成牌守卫 + 并蒂+2杂 fusionAllowsAny
    const pure2ThunderWicks: readonly WickState[] = [
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
    ];
    // 已有完整 5 张非雷顺子 [2,3,4,5,6] -> 绝不误报「差 1 张连号牌」
    const fullNonThunderStraight: readonly Card[] = [
      { id: 'ns_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'ns_f3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'ns_s4', element: 'shadow', rank: 4, seal: 'none' },
      { id: 'ns_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'ns_f6', element: 'frost', rank: 6, seal: 'none' },
      { id: 'ns_s9', element: 'shadow', rank: 9, seal: 'none' },
    ];
    expect(computeBuildNearReadyCue(fullNonThunderStraight, pure2ThunderWicks)).toBeNull();
    // 4 连非雷牌（0 雷）-> 文案明示需补雷牌连号
    const noThunder4Seq = computeBuildNearReadyCue(
      [fullNonThunderStraight[0]!, fullNonThunderStraight[1]!, fullNonThunderStraight[2]!, fullNonThunderStraight[3]!, fullNonThunderStraight[5]!],
      pure2ThunderWicks,
    )!;
    expect(noThunder4Seq).not.toBeNull();
    expect(noThunder4Seq.missingSummary).toBe('差 1 张雷牌连号凑【顺子】');

    const pure2ShadowWicks: readonly WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ];
    // 0 影对子 7 -> 文案明示需补「影7」
    const noShadowPair = computeBuildNearReadyCue(
      [
        { id: 'sp_e7', element: 'ember', rank: 7, seal: 'none' },
        { id: 'sp_f7', element: 'frost', rank: 7, seal: 'none' },
        { id: 'sp_e2', element: 'ember', rank: 2, seal: 'none' },
        { id: 'sp_f5', element: 'frost', rank: 5, seal: 'none' },
      ],
      pure2ShadowWicks,
    )!;
    expect(noShadowPair).not.toBeNull();
    expect(noShadowPair.missingSummary).toBe('差 1 张「影7」凑【三条】');
    // 已有非影三条 777 + 低点对子 44 -> 守卫返回 null，不误导去凑 4
    expect(
      computeBuildNearReadyCue(
        [
          { id: 'st_e7', element: 'ember', rank: 7, seal: 'none' },
          { id: 'st_f7', element: 'frost', rank: 7, seal: 'none' },
          { id: 'st_t7', element: 'thunder', rank: 7, seal: 'none' },
          { id: 'st_e4', element: 'ember', rank: 4, seal: 'none' },
          { id: 'st_f4', element: 'frost', rank: 4, seal: 'none' },
        ],
        pure2ShadowWicks,
      ),
    ).toBeNull();

    // 并蒂·冰火盏 + 2杂（prefersFusion 无 fusionTypes 限制）-> 仍可识别暗雷两对融合听牌
    const dualPlus2MiscWicks: readonly WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
    ];
    const miscFusionNear = computeBuildNearReadyCue(
      [
        { id: 'mf_t5', element: 'thunder', rank: 5, seal: 'none' },
        { id: 'mf_s5', element: 'shadow', rank: 5, seal: 'none' },
        { id: 'mf_s8', element: 'shadow', rank: 8, seal: 'none' },
        { id: 'mf_f2', element: 'frost', rank: 2, seal: 'none' },
      ],
      dualPlus2MiscWicks,
    )!;
    expect(miscFusionNear).not.toBeNull();
    expect(miscFusionNear.targetHandName).toBe('两对·暗雷');
    expect(miscFusionNear.missingSummary).toBe('差 1 张「雷8」凑【两对·暗雷】');
  });

  it('DOM 交互闭环：听牌留标/拆牌警告/一键「改选」对比（不自动施放）+ 计分框「筹码/倍率」标与样式 §7 回归', () => {
    type EvFn = (ev?: { stopPropagation?: () => void }) => void;
    class SwapEl {
      tagName: string;
      id = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      offsetWidth = 80;
      offsetHeight = 70;
      clientWidth = 1280;
      clientHeight = 720;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', transform: '', setProperty: () => {} };
      children: SwapEl[] = [];
      parentElement: SwapEl | null = null;
      ownerDocument: SwapDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, EvFn[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: SwapDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: SwapEl): SwapEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: SwapEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: SwapEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      }
      addEventListener(type: string, fn: EvFn): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) {
          fn({ stopPropagation: () => {} });
        }
      }
      blur(): void {}
      findByClass(cls: string): SwapEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): SwapEl[] {
        const out: SwapEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class SwapDoc {
      defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: () => {},
        removeEventListener: () => {},
        setTimeout: () => 1,
        clearTimeout: () => {},
      };
      head: SwapEl;
      private byId = new Map<string, SwapEl>();
      constructor() {
        this.head = new SwapEl(this, 'head');
      }
      getElementById(id: string): SwapEl | null {
        return this.byId.get(id) ?? null;
      }
      querySelector(): null {
        return null;
      }
      createElement(tag: string): SwapEl {
        const el = new SwapEl(this, tag);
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

    const doc = new SwapDoc();
    const mountEl = new SwapEl(doc, 'div');
    const onCast = vi.fn();
    const onSelectionChange = vi.fn();
    const overlay = new InkwickCombatOverlay({
      showCornerHud: false,
      hand: { onCast, onSelectionChange },
    });
    overlay.mount(mountEl as unknown as HTMLElement);
    try {
      const frostWicks: readonly WickState[] = [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ];
      const nearHand: readonly Card[] = [
        { id: 'ui_f2', element: 'frost', rank: 2, seal: 'none' },
        { id: 'ui_f4', element: 'frost', rank: 4, seal: 'none' },
        { id: 'ui_f7', element: 'frost', rank: 7, seal: 'none' },
        { id: 'ui_f9', element: 'frost', rank: 9, seal: 'none' },
        { id: 'ui_e3', element: 'ember', rank: 3, seal: 'none' },
        { id: 'ui_t8', element: 'thunder', rank: 8, seal: 'none' },
      ];
      const pushState = (hand: readonly Card[], allHandBaseMultBonus = 0) => {
        overlay.update({
          hud: {
            hp: 100,
            maxHp: 100,
            inkDrops: 45,
            night: 4,
            remainingSeconds: 32,
            dashCharges: 2,
            walkerId: 'frost_wanderer',
          },
          wickBar: { wicks: frostWicks },
          hand: {
            hand,
            handLimit: 8,
            drawPileCount: 22,
            discardPileCount: 0,
            drawProgress: 0.3,
            castCooldownRemaining: 0,
            allHandBaseMultBonus,
            nightNumber: 4,
          },
        });
      };

      // 1. 听牌空选态：显示软青听牌条 + 4 张霜牌挂「留」标
      pushState(nearHand);
      const ribbon = mountEl.findByClass('iw-preview-ribbon')!;
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      expect(ribbon.allText()).toContain('差 1 张霜牌凑【同元素】');
      const holdPips = mountEl.findAllByClass('iw-card-build-pip').filter((el) => el.classList.contains('is-hold'));
      expect(holdPips).toHaveLength(4);
      expect(holdPips.every((el) => el.textContent === '留')).toBe(true);

      // 2. 选 1 张纯杂牌（ui_e3）：不弹拆牌警示，且 4 张霜牌继续保留「留」标方便多选杂牌过牌
      mountEl.findAllByClass('iw-card')[4]!.click();
      expect(mountEl.findByClass('iw-preview-break-pill')).toBeNull();
      expect(
        mountEl.findAllByClass('iw-card-build-pip').filter((el) => el.classList.contains('is-hold')),
      ).toHaveLength(4);

      // 3. 改点 1 张霜牌（ui_f2）误拆听牌：立即弹「⚠ 拆散「同元素」听牌」并附听成倍差
      overlay.hand.clearSelection();
      mountEl.findAllByClass('iw-card')[0]!.click();
      const breakPill = mountEl.findByClass('iw-preview-break-pill');
      expect(breakPill).not.toBeNull();
      expect(breakPill!.textContent).toMatch(/^⚠ 拆散「同元素」听牌 · 听成 ≈ [\d,]+（[\d.]+×现打）$/);

      // 4. 凑齐 5 霜空选态：显示真实预估分数，且 allHandBaseMultBonus 变化后预览条实时刷新分数
      overlay.hand.clearSelection();
      const readyHand: readonly Card[] = [
        ...nearHand.slice(0, 4),
        { id: 'ui_f10', element: 'frost', rank: 10, seal: 'none' },
        nearHand[4]!,
      ];
      pushState(readyHand, 0);
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      const scoreTextBefore = ribbon.allText();
      expect(scoreTextBefore).toMatch(/手牌已齐【同元素】\s*≈\s*[\d,]+/);
      pushState(readyHand, 4);
      const scoreTextAfter = ribbon.allText();
      expect(scoreTextAfter).not.toBe(scoreTextBefore);

      // 5. 满手 5 霜却乱选 1 张散牌（ui_e3）：弹出「改选「同元素」」按钮，未选中的 5 张霜牌标「契」
      mountEl.findAllByClass('iw-card')[5]!.click();
      const swapBtn = mountEl.findByClass('iw-preview-swap-btn');
      expect(swapBtn).not.toBeNull();
      expect(swapBtn!.textContent).toBe('改选「同元素」');
      const readyPips = mountEl
        .findAllByClass('iw-card-build-pip')
        .filter((el) => !el.classList.contains('is-hold'));
      expect(readyPips).toHaveLength(5);
      expect(readyPips.every((el) => el.textContent === '契')).toBe(true);

      // 点击「改选「同元素」」：仅换选 5 张霜牌、绝不自动施放，且顶部霜门灯芯同步亮起 .is-preview-hit
      onCast.mockClear();
      onSelectionChange.mockClear();
      swapBtn!.click();
      expect(onCast).not.toHaveBeenCalled();
      expect(overlay.hand.getSelectedHandIndices()).toEqual([0, 1, 2, 3, 4]);
      expect(onSelectionChange).toHaveBeenCalledTimes(1);
      expect(mountEl.findByClass('iw-preview-swap-btn')).toBeNull();
      expect(mountEl.findAllByClass('is-preview-hit').length).toBeGreaterThanOrEqual(2);

      // 6. ScoreAnimationUI 计分盒明标「筹码 / 倍率」，且 .iw-score-box 保持纯数字 textContent
      const boxTags = mountEl.findAllByClass('iw-score-box-tag').map((el) => el.textContent);
      expect(boxTags).toEqual(['筹码', '倍率']);
      const chipsBox = mountEl.findByClass('is-chips')!;
      const multBox = mountEl.findByClass('is-mult')!;
      expect(chipsBox.textContent).toBe('0');
      expect(multBox.textContent).toBe('1');

      // 7. [审计 P2-1] 第一夜教学未完成时绝不渲染「改选」按钮拉偏新手；无构筑场景改选按钮 tooltip 为「此更强牌型」
      overlay.hand.clearSelection();
      const tutHand: readonly Card[] = [
        { id: 'tu_e6', element: 'ember', rank: 6, seal: 'none' },
        { id: 'tu_f6', element: 'frost', rank: 6, seal: 'none' },
        { id: 'tu_e2', element: 'ember', rank: 2, seal: 'none' },
        { id: 'tu_f3', element: 'frost', rank: 3, seal: 'none' },
        { id: 'tu_t4', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'tu_s5', element: 'shadow', rank: 5, seal: 'none' },
      ];
      const tutGuide = computeNight1TutorialGuidance(tutHand, {
        pairCast: false,
        straightCast: false,
      });
      overlay.update({
        hud: {
          hp: 100,
          maxHp: 100,
          inkDrops: 0,
          night: 1,
          remainingSeconds: 40,
          dashCharges: 2,
          walkerId: 'lantern_bearer',
        },
        wickBar: { wicks: [] },
        hand: {
          hand: tutHand,
          handLimit: 8,
          drawPileCount: 30,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
          tutorialGuidance: tutGuide,
        },
      });
      mountEl.findAllByClass('iw-card')[0]!.click();
      expect(mountEl.findByClass('iw-preview-swap-btn')).toBeNull();

      // 关闭教学且无灯芯（普通对子提示）：按钮 tooltip 说「此更强牌型」而非写死「此构筑大牌」
      overlay.update({
        hud: {
          hp: 100,
          maxHp: 100,
          inkDrops: 0,
          night: 2,
          remainingSeconds: 40,
          dashCharges: 2,
          walkerId: 'lantern_bearer',
        },
        wickBar: { wicks: [] },
        hand: {
          hand: tutHand,
          handLimit: 8,
          drawPileCount: 30,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
        },
      });
      const plainSwapBtn = mountEl.findByClass('iw-preview-swap-btn');
      expect(plainSwapBtn).not.toBeNull();
      expect(plainSwapBtn!.title).toContain('此更强牌型');
      expect(plainSwapBtn!.title).not.toContain('此构筑大牌');

      // 8. CSS & 文案安全红线检查（含计分等式 × 垂直居中补偿）
      const css = doc.head.allText();
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
      const pulseFloatRule = css.match(/\.iw-wick-pulse-float\s*\{[^}]*\}/)?.[0] ?? '';
      expect(pulseFloatRule).toContain('top: 0px');
      expect(pulseFloatRule).not.toContain('top: -8px');
      const scoreTimesRule = css.match(/^\.iw-score-times\s*\{[^}]*\}/m)?.[0] ?? '';
      expect(scoreTimesRule).toContain('margin-top: 10px');
      const aboveHandTimesRule =
        css.match(/\.iw-score-stage\.is-above-hand \.iw-score-times\s*\{[^}]*\}/)?.[0] ?? '';
      expect(aboveHandTimesRule).toContain('margin-top: 9px');
      const cinnabarDescRule = css.match(/\.iw-pack-seal-desc\.is-seal-cinnabar\s*\{[^}]*\}/)?.[0] ?? '';
      expect(cinnabarDescRule.length).toBeGreaterThan(0);
      expect(cinnabarDescRule).not.toMatch(/border-color:\s*(#C8|rgba?\(200|red|orange)/i);
      expect(mountEl.allText()).not.toMatch(
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow)\b/i,
      );
    } finally {
      overlay.destroy();
    }
  });

  it('冷门卡定向补强战中灯芯预览提示与构筑纠偏：单甩直指需成牌≥2、异系融合直指需雷火劫、86px 胶囊零截断，且雷火炉非融合对子不误亮契合/不屏蔽更好牌型', () => {
    const wicks: readonly WickState[] = [
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
    ];
    // 1. 霜对子（均未满足）：胶囊提示严格 <=7 字防 86px 截断
    const frostPairHand: readonly Card[] = [
      { id: 'cue_f6a', element: 'frost', rank: 6, seal: 'none' },
      { id: 'cue_f6b', element: 'frost', rank: 6, seal: 'none' },
    ];
    const frostPreview = computeHandPreview(frostPairHand, [0, 1], { wicks })!;
    const unmetStates = deriveWickPreviewStates(wicks, frostPreview)!;
    expect(unmetStates[0]!.status).toBe('condition_unmet');
    expect(unmetStates[0]!.badgeText).toBe('需雷/顺子');
    expect(unmetStates[0]!.badgeText.length).toBeLessThanOrEqual(7);
    expect(unmetStates[1]!.status).toBe('condition_unmet');
    expect(unmetStates[1]!.badgeText).toBe('需烬雷/雷火');
    expect(unmetStates[1]!.badgeText.length).toBeLessThanOrEqual(7);

    // 2. 单张雷牌/烬牌单甩：精准提示「需成牌≥2」（不误报「需雷/顺子」或「需烬雷/雷火」）
    const singleThunderPreview = computeHandPreview(
      [{ id: 'cue_t9', element: 'thunder', rank: 9, seal: 'none' }],
      [0],
      { wicks },
    )!;
    const singleThunderStates = deriveWickPreviewStates(wicks, singleThunderPreview)!;
    expect(singleThunderStates[0]!.badgeText).toBe('需成牌≥2');
    expect(singleThunderStates[1]!.badgeText).toBe('需成牌≥2');

    const singleEmberPreview = computeHandPreview(
      [{ id: 'cue_e9', element: 'ember', rank: 9, seal: 'none' }],
      [0],
      { wicks: [wicks[1]!] },
    )!;
    expect(deriveWickPreviewStates([wicks[1]!], singleEmberPreview)![0]!.badgeText).toBe('需成牌≥2');

    // 3. 异系融合（蒸汽爆）：非融合保底不可生效，精准直指「需雷火劫」
    const steamHand: readonly Card[] = [
      { id: 'cue_ef1', element: 'ember', rank: 7, seal: 'none' },
      { id: 'cue_ef2', element: 'ember', rank: 7, seal: 'none' },
      { id: 'cue_ef3', element: 'frost', rank: 4, seal: 'none' },
      { id: 'cue_ef4', element: 'frost', rank: 4, seal: 'none' },
    ];
    const steamPreview = computeHandPreview(steamHand, [0, 1, 2, 3], { wicks: [wicks[1]!] })!;
    expect(deriveWickPreviewStates([wicks[1]!], steamPreview)![0]!.badgeText).toBe('需雷火劫');

    // 4. 雷对子触发两者的成牌保底
    const thunderPairHand: readonly Card[] = [
      { id: 'cue_t6a', element: 'thunder', rank: 6, seal: 'none' },
      { id: 'cue_t6b', element: 'thunder', rank: 6, seal: 'none' },
    ];
    const thunderPreview = computeHandPreview(thunderPairHand, [0, 1], { wicks })!;
    const activeStates = deriveWickPreviewStates(wicks, thunderPreview)!;
    expect(activeStates[0]!.status).toBe('will_trigger');
    expect(activeStates[1]!.status).toBe('will_trigger');

    // 5. P1-1 回归：多芯构筑含并蒂·雷火炉 / 天鼓芯时，打出非专精保底对子绝不误亮金色「✦ 契合」，
    //    且保留 isBuildMismatch 与更好牌型纠偏（且 1 级下真融合仍严格高于非融合保底对子）
    const dualBuildWicks: readonly WickState[] = [
      wicks[1]!,
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
    ];
    const fusionReadyHand: readonly Card[] = [
      { id: 'fr_e6a', element: 'ember', rank: 6, seal: 'none' },
      { id: 'fr_e6b', element: 'ember', rank: 6, seal: 'none' },
      { id: 'fr_t8a', element: 'thunder', rank: 8, seal: 'none' },
      { id: 'fr_t8b', element: 'thunder', rank: 8, seal: 'none' },
    ];
    const plainPairPreview = computeHandPreview(fusionReadyHand, [0, 1], { wicks: dualBuildWicks })!;
    expect(plainPairPreview.buildSynergyLabels.some((s) => s.includes('并蒂·雷火炉'))).toBe(false);
    expect(plainPairPreview.isBuildMismatch).toBe(true);
    expect(plainPairPreview.betterHandHint).not.toBeNull();
    expect(plainPairPreview.betterHandHint!.recommendedCardIds).toEqual([
      'fr_e6a',
      'fr_e6b',
      'fr_t8a',
      'fr_t8b',
    ]);

    const realFusionPreview = computeHandPreview(fusionReadyHand, [0, 1, 2, 3], {
      wicks: dualBuildWicks,
    })!;
    expect(realFusionPreview.buildSynergyLabels.some((s) => s.includes('并蒂·雷火炉'))).toBe(true);
    expect(realFusionPreview.isBuildMismatch).toBe(false);

    // 多芯构筑含天鼓芯：手握 5 张顺子却只选雷对子时，不误亮「天鼓芯」契合，并正常提示改打顺子
    const drumBuildWicks: readonly WickState[] = [
      wicks[0]!,
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
    ];
    const straightReadyHand: readonly Card[] = [
      { id: 'sr_t3a', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'sr_t3b', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'sr_t4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'sr_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'sr_f6', element: 'frost', rank: 6, seal: 'none' },
      { id: 'sr_s7', element: 'shadow', rank: 7, seal: 'none' },
    ];
    const drumPairPreview = computeHandPreview(straightReadyHand, [0, 1], {
      wicks: drumBuildWicks,
    })!;
    expect(drumPairPreview.buildSynergyLabels.some((s) => s.includes('天鼓芯'))).toBe(false);
    expect(drumPairPreview.isBuildMismatch).toBe(true);
    expect(drumPairPreview.betterHandHint?.handType).toBe('straight');

    const drumStraightPreview = computeHandPreview(straightReadyHand, [0, 2, 3, 4, 5], {
      wicks: drumBuildWicks,
    })!;
    expect(drumStraightPreview.buildSynergyLabels.some((s) => s.includes('天鼓芯'))).toBe(true);
    expect(drumStraightPreview.isBuildMismatch).toBe(false);

    // 6. 红队 P1-4 回归：天鼓芯顺子步携带 extraCasts=1，步骤飘字显示「连放+1 ×1.12」，灯芯槽胶囊显示「连放×1.12」
    //    不再吞掉连放导致顺子(×1.12)看起来反比雷对子(×1.2)更弱；双响纯连放仍保持「连放 +1」
    const drumStraightStep = drumStraightPreview.scoringResult.steps.find(
      (s) => s.sourceId === 'wick_heaven_drum',
    )!;
    expect((drumStraightStep as { extraCasts?: number }).extraCasts).toBe(1);
    const straightStepBadge = formatScoreStepBadge(drumStraightStep);
    expect(straightStepBadge.badgeText).toBe('连放+1 ×1.12');
    expect(straightStepBadge.tone).toBe('mul_mult');

    const straightSlotView = deriveWickPreviewStates(drumBuildWicks, drumStraightPreview)!;
    expect(straightSlotView[0]!.badgeText).toBe('连放×1.12');
    expect(straightSlotView[0]!.badgeText.length).toBeLessThanOrEqual(7);
    expect(straightSlotView[0]!.tone).toBe('mul_mult');

    const pairSlotView = deriveWickPreviewStates(drumBuildWicks, drumPairPreview)!;
    expect(pairSlotView[0]!.badgeText).toBe('×1.2');
    // 天鼓芯顺子（连放×1.12，等效×2.24）的显著度严格高于普通 ×1.4 剪灯煞，且排序靠前
    const drumWithShearsWicks: readonly WickState[] = [
      { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      wicks[0]!,
    ];
    const straightVsShears = computeHandPreview(straightReadyHand, [0, 2, 3, 4, 5], {
      wicks: drumWithShearsWicks,
      nightNumber: 1,
    })!;
    const straightVsShearsSlots = deriveWickPreviewStates(drumWithShearsWicks, straightVsShears)!;
    expect(straightVsShearsSlots[1]!.badgeText).toBe('连放×1.12');
    expect(straightVsShears.triggeredWickSummary).toContain('天鼓芯 连放×1.12');
  });

  it('战中 [Tab] 构筑速览抽屉对齐升级：升级诀谱计入 handPowerMult 与 ✦ 主力标、灯芯 60Hz 原地刷新叠层数与护甲双曲线减伤%', () => {
    class DrawerEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      style: Record<string, unknown> = { display: '', transform: '', setProperty: () => {} };
      children: DrawerEl[] = [];
      ownerDocument: DrawerDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Array<() => void>>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: DrawerDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: DrawerEl): DrawerEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: DrawerEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: DrawerEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      findAll(pred: (el: DrawerEl) => boolean): DrawerEl[] {
        const out: DrawerEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class DrawerDoc {
      defaultView = {
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      head: DrawerEl;
      private byId = new Map<string, DrawerEl>();
      constructor() {
        this.head = new DrawerEl(this, 'head');
      }
      getElementById(id: string): DrawerEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): DrawerEl {
        const el = new DrawerEl(this, tag);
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

    const doc = new DrawerDoc();
    const root = new DrawerEl(doc, 'div');
    const hud = new HudUI();
    hud.mount(root as unknown as HTMLElement);
    try {
      const baseHudState = {
        night: 12,
        maxNights: 20,
        remainingSeconds: 32,
        hp: 88,
        maxHp: 110,
        armor: 15,
        dashCharges: 2,
        inkDrops: 130,
        kills: 120,
        walkerId: 'frost_wanderer' as const,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost' as const, stacks: 0 },
          { id: 'wick_crimson_lotus', sect: 'ember' as const, stacks: 18 },
        ],
        manualLevels: {
          high_card: 2,
          pair: 2,
          flush: 3,
          five_of_a_kind: 2,
        },
        allHandBaseMultBonus: 1,
        stats: {
          damagePct: 1.25,
          attackSpeed: 1.15,
          critChance: 0.12,
          dodge: 0.08,
          drawSpeed: 1.1,
          handLimit: 8,
          armor: 15,
          hpRegen: 1.5,
        },
      };
      hud.update(baseHudState);
      hud.toggleBuildDrawer(true);

      const drawer = root.findAll((el) => el.classList.contains('iw-build-drawer'))[0]!;
      const text = drawer.allText();
      // 1. 护甲双曲线减伤%（15甲=50%）与生命回复精确展示
      expect(text).toContain('护甲 / 生命回复');
      expect(text).toContain('15 (减伤50%) / +1.5/s');
      // 2. 灯芯实时叠层胶囊显示且 60Hz 原地更新（不重建抽屉 DOM）
      const stackPills = drawer.findAll((el) => el.classList.contains('iw-drawer-stack-pill'));
      expect(stackPills).toHaveLength(2);
      expect(stackPills[0]!.style.display).toBe('none');
      expect(stackPills[1]!.style.display).toBe('');
      expect(stackPills[1]!.textContent).toBe('叠 18 层');
      const lotusPillRef = stackPills[1]!;
      hud.update({
        ...baseHudState,
        kills: 135,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost' as const, stacks: 0 },
          { id: 'wick_crimson_lotus', sect: 'ember' as const, stacks: 24 },
        ],
      });
      // 原节点原地更新（零抽屉重建），归零 / 负数 / NaN 均安全原地隐去
      expect(lotusPillRef.textContent).toBe('叠 24 层');
      expect(drawer.allText()).toContain('斩墨 135');
      for (const badStacks of [0, -3, Number.NaN]) {
        hud.update({
          ...baseHudState,
          kills: 136,
          wicks: [
            { id: 'wick_snow_bridge', sect: 'frost' as const, stacks: 0 },
            { id: 'wick_crimson_lotus', sect: 'ember' as const, stacks: badStacks },
          ],
        });
        expect(lotusPillRef.style.display).toBe('none');
        expect(lotusPillRef.textContent).toBe('');
      }
      // 恢复叠层验证可重新显现
      hud.update({
        ...baseHudState,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost' as const, stacks: 0 },
          { id: 'wick_crimson_lotus', sect: 'ember' as const, stacks: 18 },
        ],
      });
      expect(lotusPillRef.style.display).toBe('');
      expect(lotusPillRef.textContent).toBe('叠 18 层');

      // 3. 升级诀谱严格计入 handPowerMult（含散牌 1× 倍率保底）+ 赤月焚纸 +1倍，并给当前构筑主力牌型（同元素）挂 ✦ 主力标
      expect(text).toContain('赤月焚纸：全+1倍');
      // 散牌 Lv.2: 20 chips × max(1, (2+1=3) * 0.3 = 0.9 -> 1) = 20
      expect(text).toContain('20×3×0.3 → 20');
      // 对子 Lv.2: 30 chips × (3+1=4) mult × 1.1 = 132
      expect(text).toContain('30×4×1.1 → 132');
      // 同元素 Lv.3: 102 × 11 × 1.52 = 1705（且标 ✦ 主力）
      expect(text).toContain('102×11×1.52 → 1705');
      // 五条 Lv.2: 185 × 20 × 2.2 = 8140
      expect(text).toContain('185×20×2.2 → 8140');
      const corePills = drawer.findAll((el) => el.classList.contains('iw-drawer-core-pill'));
      expect(corePills.length).toBeGreaterThanOrEqual(1);
      expect(corePills[0]!.textContent).toBe('✦ 主力');
      // 构筑主力牌型在「已升级诀谱」中优先置顶，避免在 720p 下被散牌/对子挤至折线外
      const manualRows = drawer.findAll((el) => el.classList.contains('iw-drawer-manual-name'));
      expect(manualRows[0]!.allText()).toContain('同元素');
      expect(manualRows[0]!.allText()).toContain('✦ 主力');

      // 4. 负护甲承伤%对齐 ShopUI 口径；负数 allHandBaseMultBonus 钳制为 0 且浮点 manualLevels 向下取整；未传 stats 不渲染护甲行
      hud.update({
        ...baseHudState,
        armor: -6,
        allHandBaseMultBonus: -5,
        manualLevels: { pair: 2.9 },
        stats: { ...baseHudState.stats, armor: -6, hpRegen: 0 },
      });
      expect(drawer.allText()).toContain('-6 (承伤+40%) / +0/s');
      expect(drawer.allText()).toContain('对子 Lv.2');
      expect(drawer.allText()).toContain('30×3×1.1 → 99');

      hud.update({
        ...baseHudState,
        stats: undefined,
      });
      expect(drawer.allText()).not.toContain('护甲 / 生命回复');

      // 5. ART_UI_DIRECTION.md §7：新增样式零 vw/vh、零红橙
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-drawer-stack-pill\s*\{[^}]*\}/,
        /\.iw-drawer-core-pill\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      hud.destroy();
    }
  });

  it('战中手牌交互与牌面可读性升级：大牌已齐一键「选中」不自动施放、牌面中文悬停解释与满手燃尽温和提示', () => {
    // 1. 纯函数 formatCombatCardTooltip：覆盖元素词条、蜡封、计分/伴弃角色、最旧牌燃尽与零英文枚举
    const scoringFrost: ReturnType<typeof buildSortedHandView>[number] = {
      card: { id: 'c_f8', element: 'frost', rank: 8, seal: 'glaze' },
      handIndex: 1,
      displayIndex: 1,
      hotkey: 2,
      isSelected: true,
      scoreRole: 'scoring',
      isOldestBurnCandidate: false,
    };
    const tipScoring = formatCombatCardTooltip(scoringFrost, 'flush');
    expect(tipScoring).toContain('霜 8（霜牌 · 冻结减速）');
    expect(tipScoring).toContain('琉璃：');
    expect(tipScoring).toContain('当前参与成牌计分');
    expect(tipScoring).not.toMatch(/\b(frost|glaze|scoring|flush)\b/i);

    const tipHighCard = formatCombatCardTooltip(scoringFrost, 'high_card');
    expect(tipHighCard).toContain('当前参与散牌计分');

    const burnPlain: ReturnType<typeof buildSortedHandView>[number] = {
      card: { id: 'c_e2', element: 'ember', rank: 2, seal: 'none' },
      handIndex: 0,
      displayIndex: 0,
      hotkey: 1,
      isSelected: true,
      scoreRole: 'discard_plain',
      isOldestBurnCandidate: true,
    };
    const tipBurnPlain = formatCombatCardTooltip(burnPlain, 'pair');
    expect(tipBurnPlain).toContain('不参与计分，施放时一并伴弃换新牌');
    expect(tipBurnPlain).toContain('满手再摸牌将燃尽入弃牌堆，打出牌腾位可免燃尽');
    expect(tipBurnPlain).not.toContain('烧毁');

    const burnInk: ReturnType<typeof buildSortedHandView>[number] = {
      card: { id: 'c_s3', element: 'shadow', rank: 3, seal: 'ink_seal' },
      handIndex: 0,
      displayIndex: 0,
      hotkey: 1,
      isSelected: true,
      scoreRole: 'discard_ink_seal',
      isOldestBurnCandidate: true,
    };
    const tipBurnInk = formatCombatCardTooltip(burnInk, 'pair');
    expect(tipBurnInk).toContain('引爆墨爆并补 1 牌');
    expect(tipBurnInk).toContain('燃尽弃置并仅触发墨爆（不补牌）');

    // 2. HandUI DOM 闭环：buildReady 一键「选中」仅选牌不施放 + 牌面 title + 满手燃尽提示（素纸 vs 墨封）
    type HandListener = (ev?: { stopPropagation?: () => void }) => void;
    class HandReadEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', transform: '', setProperty: () => {} };
      children: HandReadEl[] = [];
      parentElement: HandReadEl | null = null;
      ownerDocument: HandReadDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, HandListener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: HandReadDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: HandReadEl): HandReadEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: HandReadEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: HandReadEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      blur(): void {}
      addEventListener(type: string, fn: HandListener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({ stopPropagation: () => {} });
      }
      findAll(pred: (el: HandReadEl) => boolean): HandReadEl[] {
        const out: HandReadEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class HandReadDoc {
      defaultView = {
        addEventListener: () => {},
        removeEventListener: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      };
      head: HandReadEl;
      private byId = new Map<string, HandReadEl>();
      constructor() {
        this.head = new HandReadEl(this, 'head');
      }
      getElementById(id: string): HandReadEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): HandReadEl {
        const el = new HandReadEl(this, tag);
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

    const doc = new HandReadDoc();
    const root = new HandReadEl(doc, 'div');
    let castCalls = 0;
    const selectionHistory: number[][] = [];
    const handUI = new HandUI({
      bindGlobalContextMenu: false,
      onCast: () => {
        castCalls++;
        return true;
      },
      onSelectionChange: (indices) => selectionHistory.push([...indices]),
    });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const readyHand: Card[] = [
        { id: 'r1', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'r2', element: 'thunder', rank: 5, seal: 'gold_wax' },
        { id: 'r3', element: 'frost', rank: 6, seal: 'none' },
        { id: 'r4', element: 'ember', rank: 7, seal: 'none' },
        { id: 'r5', element: 'shadow', rank: 8, seal: 'none' },
      ];
      handUI.update({
        hand: readyHand,
        handLimit: 8,
        drawPileCount: 25,
        discardPileCount: 2,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
      });
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      const selectBtn = root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]!;
      expect(selectBtn.textContent).toBe('选中「顺子」');

      // 牌面自带纯中文悬停解释
      const cards = root.findAll((el) => el.classList.contains('iw-card'));
      expect(cards[1]!.title).toContain('雷 5（雷牌 · 弹跳连锁）');
      expect(cards[1]!.title).toContain('金蜡');

      // interactive=false 时点「选中」被安全忽略
      handUI.update({
        hand: readyHand,
        handLimit: 8,
        drawPileCount: 25,
        discardPileCount: 2,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
        interactive: false,
      });
      root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]!.click();
      expect(root.findAll((el) => el.classList.contains('is-selected'))).toHaveLength(0);

      // interactive=true 时点「选中「顺子」」-> 瞬间选中对应牌并展示实算预览，绝不自动施放
      handUI.update({
        hand: readyHand,
        handLimit: 8,
        drawPileCount: 25,
        discardPileCount: 2,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
        interactive: true,
      });
      root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]!.click();
      expect(castCalls).toBe(0);
      expect(root.findAll((el) => el.classList.contains('is-selected')).length).toBeGreaterThanOrEqual(4);
      expect(selectionHistory.length).toBeGreaterThanOrEqual(1);
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
      expect(ribbon.allText()).toContain('顺子');

      // 满手 8/8 无灯芯空选 -> 温和展示「满手将燃尽」提示，且最旧牌带燃尽解释；最旧牌为墨封时切「满手墨爆」
      handUI.clearSelection();
      const fullPlainHand: Card[] = [
        { id: 'fp0', element: 'ember', rank: 1, seal: 'none' },
        { id: 'fp1', element: 'frost', rank: 3, seal: 'none' },
        { id: 'fp2', element: 'thunder', rank: 8, seal: 'none' },
        { id: 'fp3', element: 'shadow', rank: 7, seal: 'none' },
        { id: 'fp4', element: 'ember', rank: 9, seal: 'none' },
        { id: 'fp5', element: 'frost', rank: 2, seal: 'none' },
        { id: 'fp6', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'fp7', element: 'shadow', rank: 10, seal: 'none' },
      ];
      handUI.update({
        hand: fullPlainHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.65,
        castCooldownRemaining: 0,
        wicks: [],
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(true);
      expect(ribbon.classList.contains('is-empty')).toBe(false);
      expect(ribbon.allText()).toContain('满手将燃尽');
      expect(ribbon.allText()).toContain('燃尽最旧牌入弃牌堆');
      const fullCards = root.findAll((el) => el.classList.contains('iw-card'));
      expect(fullCards[0]!.title).toContain('最旧牌：满手再摸牌将燃尽入弃牌堆');

      handUI.update({
        hand: [{ ...fullPlainHand[0]!, seal: 'ink_seal' }, ...fullPlainHand.slice(1)],
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.65,
        castCooldownRemaining: 0,
        wicks: [],
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(true);
      expect(ribbon.allText()).toContain('满手墨爆');
      expect(ribbon.allText()).toContain('仅引爆墨爆（不补牌）');

      // 抽牌堆为空但弃牌堆非空时仍会洗回抽牌并触发溢出燃尽 -> 正确展示 is-burnout-warn
      handUI.update({
        hand: fullPlainHand,
        handLimit: 8,
        drawPileCount: 0,
        discardPileCount: 5,
        drawProgress: 0.65,
        castCooldownRemaining: 0,
        wicks: [],
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(true);
      expect(root.findAll((el) => el.classList.contains('iw-card'))[0]!.classList.contains('is-burning-soon')).toBe(true);

      // 从 is-burnout-warn 点选手牌进入预览态时，is-burnout-warn 被彻底清理
      root.findAll((el) => el.classList.contains('iw-card'))[0]!.click();
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(false);
      handUI.clearSelection();

      // 抽牌堆与弃牌堆均空时（对齐 deck.ts:319 绝不燃尽规则），预览条、首张手牌燃尽条与 title 同步静默不误报
      handUI.update({
        hand: fullPlainHand,
        handLimit: 8,
        drawPileCount: 0,
        discardPileCount: 0,
        drawProgress: 0.65,
        castCooldownRemaining: 0,
        wicks: [],
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(false);
      expect(ribbon.classList.contains('is-empty')).toBe(true);
      const emptyPileCards = root.findAll((el) => el.classList.contains('iw-card'));
      expect(emptyPileCards[0]!.classList.contains('is-burning-soon')).toBe(false);
      expect(emptyPileCards[0]!.title).not.toContain('满手再摸牌将燃尽');

      // 持有灯芯但既未齐牌也未听牌时，8/8 满手应走 empty_build|plain 并在降回 7/8 时无残留切空态
      const scatter8Hand: Card[] = [
        { id: 'sc0', element: 'ember', rank: 1, seal: 'none' },
        { id: 'sc1', element: 'frost', rank: 3, seal: 'none' },
        { id: 'sc2', element: 'thunder', rank: 5, seal: 'none' },
        { id: 'sc3', element: 'shadow', rank: 7, seal: 'none' },
        { id: 'sc4', element: 'ember', rank: 9, seal: 'none' },
        { id: 'sc5', element: 'frost', rank: 10, seal: 'none' },
        { id: 'sc6', element: 'thunder', rank: 2, seal: 'none' },
        { id: 'sc7', element: 'shadow', rank: 4, seal: 'none' },
      ];
      handUI.update({
        hand: scatter8Hand,
        handLimit: 8,
        drawPileCount: 18,
        discardPileCount: 0,
        drawProgress: 0.5,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_ember_furnace', sect: 'ember', stacks: 0 }],
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(true);
      handUI.update({
        hand: scatter8Hand.slice(0, 7),
        handLimit: 8,
        drawPileCount: 18,
        discardPileCount: 0,
        drawProgress: 0.5,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_ember_furnace', sect: 'ember', stacks: 0 }],
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(false);
      expect(ribbon.classList.contains('is-empty')).toBe(true);

      // 初夜教学激活时，即使手牌满足 buildReady 或 8/8 满手，也保持 is-tutorial-coach 不抢占
      const tutorialMock = {
        targetHandType: 'pair' as const,
        completed: false,
        pairDone: false,
        straightDone: false,
        recommendedAction: 'cast' as const,
        recommendedCardIds: ['fp0', 'fp1'],
        idleTitle: '初夜牌型 · 1/2',
        idleHint: '点选两张同点符牌凑出【对子】施放',
      };
      handUI.update({
        hand: fullPlainHand,
        handLimit: 8,
        drawPileCount: 15,
        discardPileCount: 0,
        drawProgress: 0.5,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
        tutorialGuidance: tutorialMock,
      });
      expect(ribbon.classList.contains('is-tutorial-coach')).toBe(true);
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(false);
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
      expect(root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))).toHaveLength(0);

      // ART_UI_DIRECTION.md §7 & 透传约定：预览条本体 pointer-events: none、仅按钮 pointer-events: auto，新增样式零 vw/vh、零红橙
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      const ribbonBaseRule = cssText.match(/\.iw-preview-ribbon\s*\{[^}]*\}/)?.[0] ?? '';
      const swapBtnRule = cssText.match(/\.iw-preview-swap-btn\s*\{[^}]*\}/)?.[0] ?? '';
      expect(ribbonBaseRule).toMatch(/pointer-events:\s*none\b/);
      expect(swapBtnRule).toMatch(/pointer-events:\s*auto\b/);
      for (const selRe of [
        /\.iw-preview-ribbon\.is-burnout-warn\s*\{[^}]*\}/,
        /\.iw-burnout-cue-badge\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      handUI.destroy();
    }
  });

  it('战中施法动画零回流重构与灯芯栏顺位可读性：双关键帧交替零 offsetWidth 读取 + 40 枚灯芯排位口径校验', () => {
    // 1. formatWickOrderTip：遍历全量 40 枚灯芯 + 全 6 条分支，严格纯中文零英文、不误导纯筹码
    const allWicks = Object.values(WICKS_BY_ID);
    expect(allWicks.length).toBeGreaterThanOrEqual(40);
    for (const def of allWicks) {
      const combatTip = formatWickOrderTip(def, false);
      const shopTip = formatWickOrderTip(def, true);
      expect(combatTip.length).toBeGreaterThan(8);
      expect(combatTip).not.toContain('可拖拽换序');
      expect(shopTip).toContain('（可拖拽换序）');
      expect(combatTip).not.toMatch(/\b(on_score|on_card_scored|on_held_card|addMult|mulMult|addChips)\b/i);
    }

    // 精确核对 6 类规则分支（含纯筹码绝不误导「放左收益更高」）
    const mkDef = (scoringRules: (typeof allWicks)[number]['scoringRules']): (typeof allWicks)[number] => ({
      ...allWicks[0]!,
      scoringRules,
    });
    expect(formatWickOrderTip(mkDef([{ phase: 'on_score', mulMult: 1.5 }]), true)).toContain('总分 ×倍率 宜放靠右槽位');
    expect(formatWickOrderTip(mkDef([{ phase: 'on_score', addMult: 6 }]), false)).toContain('总分 +倍率 宜放靠左槽位');
    expect(formatWickOrderTip(mkDef([{ phase: 'on_score', addMult: 4, mulMult: 1.4 }]), true)).toContain('兼含总分 +倍率 与 ×倍率');
    expect(formatWickOrderTip(mkDef([{ phase: 'on_card_scored', mulMult: 1.25 }]), false)).toContain('逐牌/留手 ×倍率');
    expect(formatWickOrderTip(mkDef([{ phase: 'on_held_card', addMult: 3 }]), true)).toContain('逐牌/留手 +倍率');
    const pureChipsTip = formatWickOrderTip(mkDef([{ phase: 'on_score', addChips: 60 }]), true);
    expect(pureChipsTip).toContain('同阶段按 #1 → #5 从左到右依次生效（可拖拽换序）');
    expect(pureChipsTip).not.toContain('放靠左');
    expect(formatWickOrderTip(undefined, false)).toContain('触发顺位：同阶段按 #1 → #5 从左到右依次生效');

    // 2. 运行时零回流陷阱 DOM：任何读取 offsetWidth / offsetHeight / getBoundingClientRect 立即计数
    let reflowReads = 0;
    const scheduled = new Map<number, () => void>();
    let nextTimerId = 1;

    class ZeroReflowEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      draggable = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = {
        display: '',
        left: '',
        top: '',
        bottom: '',
        fontSize: '',
        color: '',
        borderColor: '',
        alignItems: '',
        justifyContent: '',
        gap: '',
        setProperty: () => {},
      };
      children: ZeroReflowEl[] = [];
      parentElement: ZeroReflowEl | null = null;
      ownerDocument: ZeroReflowDoc;
      private classes = new Set<string>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      get offsetWidth(): number {
        reflowReads++;
        return 100;
      }
      get offsetHeight(): number {
        reflowReads++;
        return 60;
      }
      getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
        reflowReads++;
        return { left: 0, top: 0, width: 100, height: 60 };
      }
      set innerHTML(_v: string) {}
      constructor(doc: ZeroReflowDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: ZeroReflowEl): ZeroReflowEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: ZeroReflowEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: ZeroReflowEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      }
      addEventListener(): void {}
      findAll(pred: (el: ZeroReflowEl) => boolean): ZeroReflowEl[] {
        const out: ZeroReflowEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }

    class ZeroReflowDoc {
      defaultView = {
        innerWidth: 1280,
        innerHeight: 720,
        setTimeout: (fn: () => void) => {
          const id = nextTimerId++;
          scheduled.set(id, fn);
          return id;
        },
        clearTimeout: (id: number) => {
          scheduled.delete(id);
        },
      };
      head: ZeroReflowEl;
      private byId = new Map<string, ZeroReflowEl>();
      constructor() {
        this.head = new ZeroReflowEl(this, 'head');
      }
      getElementById(id: string): ZeroReflowEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ZeroReflowEl {
        const el = new ZeroReflowEl(this, tag);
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

    const doc = new ZeroReflowDoc();
    const root = new ZeroReflowEl(doc, 'div');
    const wickBar = new WickBarUI();
    const scoreUI = new ScoreAnimationUI();
    wickBar.mount(root as unknown as HTMLElement);
    scoreUI.mount(root as unknown as HTMLElement);
    try {
      const sampleWicks: WickState[] = [
        { id: 'wick_hearth_coal', sect: 'ember', stacks: 0 },
        { id: 'wick_thunder_drum', sect: 'thunder', stacks: 0 },
      ];
      wickBar.update({ wicks: sampleWicks, reorderEnabled: true });

      const orderTips = root.findAll((el) => el.classList.contains('iw-tip-order'));
      expect(orderTips).toHaveLength(2);
      expect(orderTips[0]!.textContent).toContain('（可拖拽换序）');
      expect(orderTips[1]!.textContent).toContain('（可拖拽换序）');

      // WickBarUI.pulseSlot 连续脉冲 + 切换减益态：alt 类严格交替、定时器到期清理干净、0 次回流读取
      const slots = root.findAll((el) => el.classList.contains('iw-wick-slot'));
      reflowReads = 0;
      wickBar.pulseSlot(0, '+12筹', 'chips');
      expect(slots[0]!.classList.contains('is-pulsing')).toBe(true);
      expect(slots[0]!.classList.contains('is-pulsing-alt')).toBe(true);

      wickBar.pulseSlot(0, '+5倍', 'add_mult');
      expect(slots[0]!.classList.contains('is-pulsing')).toBe(true);
      expect(slots[0]!.classList.contains('is-pulsing-alt')).toBe(false);

      wickBar.pulseSlot(0, '×0.75', 'nerf_mult');
      expect(slots[0]!.classList.contains('is-pulsing')).toBe(false);
      expect(slots[0]!.classList.contains('is-pulsing-nerf')).toBe(true);
      expect(slots[0]!.classList.contains('is-pulsing-alt')).toBe(true);
      expect(reflowReads).toBe(0);

      // 到期清理全部 3 个脉冲类
      for (const fn of [...scheduled.values()]) fn();
      scheduled.clear();
      expect(slots[0]!.classList.contains('is-pulsing')).toBe(false);
      expect(slots[0]!.classList.contains('is-pulsing-nerf')).toBe(false);
      expect(slots[0]!.classList.contains('is-pulsing-alt')).toBe(false);

      // ScoreAnimationUI.play 连续两轮播完所有步进 + 终章印章 + clear()：alt 类严格交替、0 次回流读取
      const breakdown: ScoreBreakdown = {
        handType: 'straight',
        playedCardIds: ['t4'],
        scoringCardIds: ['t4'],
        primaryElement: 'thunder',
        fusionType: null,
        baseChips: 45,
        baseMult: 5,
        steps: [
          {
            sourceType: 'wick',
            sourceId: 'wick_hearth_coal',
            label: '炉心炭',
            chipsDelta: 20,
            multDelta: 4,
            chipsAfter: 65,
            multAfter: 9,
          },
          {
            sourceType: 'wick',
            sourceId: 'wick_thunder_drum',
            label: '天鼓芯',
            xMult: 1.5,
            chipsAfter: 65,
            multAfter: 13.5,
          },
        ],
        finalChips: 65,
        finalMult: 13.5,
        finalScore: 878,
        retriggerCount: 0,
        shatteredCardIds: [],
        returnedCardIds: [],
        bonusDrawCount: 0,
        inkDropDelta: 0,
      };

      const chipsBox = root.findAll((el) => el.classList.contains('iw-score-box') && el.classList.contains('is-chips'))[0]!;
      const multBox = root.findAll((el) => el.classList.contains('iw-score-box') && el.classList.contains('is-mult'))[0]!;
      const finalStamp = root.findAll((el) => el.classList.contains('iw-score-final-stamp'))[0]!;

      reflowReads = 0;
      scoreUI.play(breakdown, { equippedWicks: sampleWicks, placement: 'above-hand', emitOverheadNumber: false });
      const round1Fns = [...scheduled.values()];
      scheduled.clear();
      // 执行 step 0, step 1, finalBurst（跳过最后的 hideTimer）
      round1Fns[0]!();
      const chipsAltAfterStep0 = chipsBox.classList.contains('is-pop-alt');
      const multAltAfterStep0 = multBox.classList.contains('is-pop-alt');
      expect(chipsBox.classList.contains('is-pop')).toBe(true);
      expect(multBox.classList.contains('is-pop')).toBe(true);
      round1Fns[1]!();
      expect(multBox.classList.contains('is-pop-alt')).toBe(!multAltAfterStep0);
      round1Fns[2]!();
      expect(chipsBox.classList.contains('is-pop-alt')).toBe(!chipsAltAfterStep0);
      expect(finalStamp.classList.contains('is-visible')).toBe(true);
      const stampAltAfterRound1 = finalStamp.classList.contains('is-visible-alt');

      // 第二次连续施放：印章 is-visible-alt 翻转，且全程 0 回流读取
      scoreUI.play(breakdown, { equippedWicks: sampleWicks, placement: 'above-hand', emitOverheadNumber: false });
      expect(finalStamp.classList.contains('is-visible')).toBe(false);
      const round2Fns = [...scheduled.values()];
      scheduled.clear();
      round2Fns[2]!();
      expect(finalStamp.classList.contains('is-visible')).toBe(true);
      expect(finalStamp.classList.contains('is-visible-alt')).toBe(!stampAltAfterRound1);
      expect(reflowReads).toBe(0);

      // clear() 清理状态类
      scoreUI.clear();
      expect(finalStamp.classList.contains('is-visible')).toBe(false);
      expect(finalStamp.classList.contains('is-visible-alt')).toBe(false);
      expect(chipsBox.classList.contains('is-pop')).toBe(false);
      expect(multBox.classList.contains('is-pop')).toBe(false);

      // CSS 双关键帧与 ART_UI_DIRECTION.md §7 防回归
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(cssText).toMatch(/\.iw-wick-slot\.is-pulsing\.is-pulsing-alt\s*\{[^}]*animation-name:\s*iw-wick-pulse-alt/);
      expect(cssText).toMatch(/\.iw-wick-slot\.is-pulsing-nerf\.is-pulsing-alt\s*\{[^}]*animation-name:\s*iw-wick-pulse-alt/);
      expect(cssText).toMatch(/\.iw-score-box\.is-pop\.is-pop-alt\s*\{[^}]*animation-name:\s*iw-num-pop-alt/);
      expect(cssText).toMatch(/\.iw-score-final-stamp\.is-visible\.is-visible-alt\s*\{[^}]*animation-name:\s*iw-seal-slam-alt/);
      expect(cssText).toContain('@keyframes iw-wick-pulse-alt');
      expect(cssText).toContain('@keyframes iw-num-pop-alt');
      expect(cssText).toContain('@keyframes iw-seal-slam-alt');
      const tipOrderRule = cssText.match(/\.iw-tip-order\s*\{[^}]*\}/)?.[0] ?? '';
      expect(tipOrderRule.length).toBeGreaterThan(0);
      expect(tipOrderRule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      expect(tipOrderRule).not.toMatch(/\d+(vw|vh)\b/);
    } finally {
      wickBar.destroy();
      scoreUI.destroy();
    }
  });

  it('阵图师实时引阵回响预估 + 散牌保桩 vs 成牌引阵决策胶囊（单源对齐 formation.ts + HandUI 60Hz 刷新 + §7 CSS）', () => {
    const handWithPairAndStraight: Card[] = [
      { id: 'fm_e6', element: 'ember', rank: 6, seal: 'none' },
      { id: 'fm_f6', element: 'frost', rank: 6, seal: 'none' },
      { id: 'fm_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'fm_s3', element: 'shadow', rank: 3, seal: 'none' },
      { id: 'fm_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'fm_f5', element: 'frost', rank: 5, seal: 'none' },
    ];

    // 1. 严格零漂移：其他 6 名行者即便带 3 桩也恒返回 null；阵图师 0 / 负 / NaN 桩也恒返回 null
    const nonFormationWalkers: readonly WalkerId[] = [
      'lantern_bearer',
      'book_burner',
      'frost_wanderer',
      'thunder_disciple',
      'faceless_actor',
      'gambler',
    ];
    for (const wid of nonFormationWalkers) {
      expect(
        computeHandFormationPreview({
          walkerId: wid,
          handType: 'pair',
          activeFormationNodes: 3,
          finalScore: 500,
        }),
      ).toBeNull();
      const nonFmPreview = computeHandPreview(handWithPairAndStraight, [0, 1], {
        walkerId: wid,
        activeFormationNodes: 3,
      })!;
      expect(nonFmPreview.formationPreview).toBeNull();
    }
    for (const zeroNodes of [undefined, 0, -1, Number.NaN]) {
      expect(
        computeHandFormationPreview({
          walkerId: 'formation_master',
          handType: 'pair',
          activeFormationNodes: zeroNodes,
          finalScore: 500,
        }),
      ).toBeNull();
    }
    expect(
      computeHandPreview(handWithPairAndStraight, [0, 1], {
        walkerId: 'formation_master',
        activeFormationNodes: 0,
      })!.formationPreview,
    ).toBeNull();

    // 2. 阵图师 1 / 2 / 3 桩 + 成牌（对子与顺子）：100% 单源对齐 DEFAULT_FORMATION_CONFIG (0.28 / 0.45 / 0.72)
    const expectedMults: readonly [number, number, string][] = [
      [1, DEFAULT_FORMATION_CONFIG.detonateDamageMult1, '✦ 引阵·1桩 +28%'],
      [2, DEFAULT_FORMATION_CONFIG.detonateDamageMult2, '✦ 引阵·2桩 +45%'],
      [3, DEFAULT_FORMATION_CONFIG.detonateDamageMult3, '✦ 引阵·三才 +72%'],
    ];
    for (const [nodes, expectedMult, expectedBadge] of expectedMults) {
      const pairPrev = computeHandPreview(handWithPairAndStraight, [0, 1], {
        walkerId: 'formation_master',
        activeFormationNodes: nodes,
      })!;
      const fp = pairPrev.formationPreview!;
      expect(fp).not.toBeNull();
      expect(fp.willDetonate).toBe(true);
      expect(fp.activeNodes).toBe(nodes);
      expect(fp.detonateMult).toBe(expectedMult);
      expect(fp.baseDetonateMult).toBe(expectedMult);
      expect(fp.bonusDetonateMult).toBe(0);
      expect(fp.retainNodes).toBe(0);
      expect(fp.echoScoreBonus).toBe(Math.round(pairPrev.estimatedScore * expectedMult));
      expect(fp.equivalentTotalScore).toBe(pairPrev.estimatedScore + fp.echoScoreBonus);
      expect(fp.badgeText).toBe(expectedBadge);
      expect(fp.tooltipText).toContain(`+${Math.round(expectedMult * 100)}%`);
      expect(fp.tooltipText).toContain(fp.equivalentTotalScore.toLocaleString('en-US'));
      expect(fp.badgeText).not.toMatch(/[a-zA-Z_]/);
      expect(fp.tooltipText).not.toMatch(/[a-zA-Z_]/);
    }

    // 超上限桩数夹取至 maxNodes (3)，且顺子同样引爆
    const straightPrev = computeHandPreview(handWithPairAndStraight, [2, 3, 4, 5, 0], {
      walkerId: 'formation_master',
      activeFormationNodes: 9,
    })!;
    expect(straightPrev.handType).toBe('straight');
    expect(straightPrev.formationPreview!.activeNodes).toBe(DEFAULT_FORMATION_CONFIG.maxNodes);
    expect(straightPrev.formationPreview!.willDetonate).toBe(true);
    expect(straightPrev.formationPreview!.detonateMult).toBe(
      DEFAULT_FORMATION_CONFIG.detonateDamageMult3,
    );

    // 3. 阵图师专属灯芯联动：「三才阵芯」(+18% -> +90%) 与「八卦走马灯」(3 桩留 1 桩)
    const fullComboPrev = computeHandPreview(handWithPairAndStraight, [0, 1], {
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 4,
      wicks: [
        { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
        { id: 'wick_bagua_lantern', sect: 'misc', stacks: 2 },
      ],
    })!;
    const comboFp = fullComboPrev.formationPreview!;
    expect(comboFp.willDetonate).toBe(true);
    expect(comboFp.baseDetonateMult).toBe(0.72);
    expect(comboFp.bonusDetonateMult).toBe(0.18);
    expect(comboFp.detonateMult).toBe(0.9);
    expect(comboFp.retainNodes).toBe(1);
    expect(comboFp.echoScoreBonus).toBe(Math.round(fullComboPrev.estimatedScore * 0.9));
    expect(comboFp.equivalentTotalScore).toBe(fullComboPrev.estimatedScore + comboFp.echoScoreBonus);
    expect(comboFp.badgeText).toBe('✦ 引阵·三才 +90%（留1桩）');
    expect(comboFp.tooltipText).toContain('含阵芯 +18%');
    expect(comboFp.tooltipText).toContain('保留最新 1 桩快速续阵');
    expect(comboFp.badgeText).not.toMatch(/[a-zA-Z_]/);
    expect(comboFp.tooltipText).not.toMatch(/[a-zA-Z_]/);

    // 4. 引阵回响单次结算不随 extraCasts 连放复乘（「双响」两对连放 ×2）
    const twoPairHand: Card[] = [
      { id: 'tp1', element: 'ember', rank: 8, seal: 'none' },
      { id: 'tp2', element: 'ember', rank: 8, seal: 'none' },
      { id: 'tp3', element: 'frost', rank: 5, seal: 'none' },
      { id: 'tp4', element: 'frost', rank: 5, seal: 'none' },
    ];
    const doubleEchoPrev = computeHandPreview(twoPairHand, [0, 1, 2, 3], {
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      wicks: [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
    })!;
    expect(doubleEchoPrev.extraCasts).toBe(1);
    expect(doubleEchoPrev.formationPreview!.echoScoreBonus).toBe(
      Math.round(doubleEchoPrev.estimatedScore * DEFAULT_FORMATION_CONFIG.detonateDamageMult3),
    );
    expect(doubleEchoPrev.formationPreview!.equivalentTotalScore).toBe(
      doubleEchoPrev.estimatedScore * 2 + doubleEchoPrev.formationPreview!.echoScoreBonus,
    );
    expect(doubleEchoPrev.formationPreview!.tooltipText).toContain('不随连放 ×2 复乘');

    // 5. 阵图师 3 桩 + 散牌（同时手牌可凑对子/顺子）-> 保桩不引阵 + betterHandHint 并存
    const highCardPrev = computeHandPreview(handWithPairAndStraight, [2], {
      walkerId: 'formation_master',
      activeFormationNodes: 3,
    })!;
    expect(highCardPrev.handType).toBe('high_card');
    expect(highCardPrev.betterHandHint).not.toBeNull();
    const preserveFp = highCardPrev.formationPreview!;
    expect(preserveFp.willDetonate).toBe(false);
    expect(preserveFp.activeNodes).toBe(3);
    expect(preserveFp.detonateMult).toBe(DEFAULT_FORMATION_CONFIG.detonateDamageMult3);
    expect(preserveFp.retainNodes).toBe(0);
    expect(preserveFp.echoScoreBonus).toBe(0);
    expect(preserveFp.equivalentTotalScore).toBe(highCardPrev.estimatedScore);
    expect(preserveFp.badgeText).toBe('保桩·不引阵（留3桩）');
    expect(preserveFp.tooltipText).toContain('散牌不会引爆');
    expect(preserveFp.tooltipText).toContain('保留全部 3 桩');
    expect(preserveFp.tooltipText).toContain('+72%');
    expect(preserveFp.badgeText).not.toMatch(/[a-zA-Z_]/);
    expect(preserveFp.tooltipText).not.toMatch(/[a-zA-Z_]/);

    // 6. 真实 HandUI DOM 渲染、改选切换、60Hz 桩数实时刷新（3 -> 2 -> 1 -> 0 立即移除）、§7 CSS 校验
    type FmListener = (ev?: unknown) => void;
    class FmEl {
      id = '';
      tagName: string;
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      offsetWidth = 100;
      offsetHeight = 100;
      dataset: Record<string, string> = {};
      children: FmEl[] = [];
      parentElement: FmEl | null = null;
      ownerDocument: FmDoc;
      listeners = new Map<string, FmListener[]>();
      style: Record<string, unknown> = { setProperty: () => {} };
      private classes = new Set<string>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: FmDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: FmEl): FmEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: FmEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: FmEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      blur(): void {}
      addEventListener(type: string, fn: FmListener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({ stopPropagation: () => {} });
      }
      findAll(pred: (el: FmEl) => boolean): FmEl[] {
        const out: FmEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }
    class FmDoc {
      defaultView = {
        addEventListener: () => {},
        removeEventListener: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      };
      head: FmEl;
      private byId = new Map<string, FmEl>();
      constructor() {
        this.head = new FmEl(this, 'head');
      }
      getElementById(id: string): FmEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): FmEl {
        const el = new FmEl(this, tag);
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

    const doc = new FmDoc();
    const root = new FmEl(doc, 'div');
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const baseState = {
        hand: handWithPairAndStraight,
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.4,
        castCooldownRemaining: 0,
        walkerId: 'formation_master' as WalkerId,
        activeFormationNodes: 3,
      };
      handUI.update(baseState);

      // 选中第 3 张散牌 (fm_t2)：同时渲染「保桩·不引阵（留3桩）」与「可凑更强牌型 + 改选按钮」
      const cards = root.findAll((el) => el.classList.contains('iw-card'));
      cards[2]!.click();
      let pill = root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))[0]!;
      expect(pill).toBeDefined();
      expect(pill.classList.contains('is-preserve')).toBe(true);
      expect(pill.classList.contains('is-detonate')).toBe(false);
      expect(pill.dataset.formationMode).toBe('preserve');
      expect(pill.textContent).toBe('保桩·不引阵（留3桩）');
      expect(pill.title).toContain('保留全部 3 桩');
      expect(root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))).toHaveLength(1);
      const swapBtn = root.findAll((el) => el.classList.contains('iw-preview-swap-btn'))[0]!;
      expect(swapBtn).toBeDefined();

      // 一键改选成牌：胶囊瞬间翻转成 .is-detonate（✦ 引阵·三才 +72%）
      swapBtn.click();
      pill = root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))[0]!;
      expect(pill.classList.contains('is-detonate')).toBe(true);
      expect(pill.classList.contains('is-preserve')).toBe(false);
      expect(pill.dataset.formationMode).toBe('detonate');
      expect(pill.textContent).toBe('✦ 引阵·三才 +72%');
      expect(pill.title).toContain('三才墨阵');

      // 装配三才阵芯 + 八卦走马灯后即时升级为「✦ 引阵·三才 +90%（留1桩）」
      handUI.update({
        ...baseState,
        enemiesInsideFormation: 3,
        wicks: [
          { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
          { id: 'wick_bagua_lantern', sect: 'misc', stacks: 1 },
        ],
      });
      pill = root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))[0]!;
      expect(pill.textContent).toBe('✦ 引阵·三才 +90%（留1桩）');

      // 桩数变化 3 -> 2 -> 1 -> 0 时 60Hz previewKey 即时刷新并在 0 桩立刻移除胶囊
      handUI.update({ ...baseState, activeFormationNodes: 2 });
      pill = root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))[0]!;
      expect(pill.textContent).toBe('✦ 引阵·2桩 +45%');

      handUI.update({ ...baseState, activeFormationNodes: 1 });
      pill = root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))[0]!;
      expect(pill.textContent).toBe('✦ 引阵·1桩 +28%');

      handUI.update({ ...baseState, activeFormationNodes: 0 });
      expect(root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))).toHaveLength(0);

      // 切回非阵图师行者即使传 3 桩也不渲染胶囊
      handUI.update({ ...baseState, walkerId: 'lantern_bearer', activeFormationNodes: 3 });
      expect(root.findAll((el) => el.classList.contains('iw-preview-formation-pill'))).toHaveLength(0);

      // ART_UI_DIRECTION.md §7 CSS 正则校验（0 vw/vh、0 红橙描边/外发光）
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-preview-formation-pill\s*\{[^}]*\}/,
        /\.iw-preview-formation-pill\.is-detonate\s*\{[^}]*\}/,
        /\.iw-preview-formation-pill\.is-preserve\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/i);
        expect(rule).not.toMatch(/#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
    } finally {
      handUI.destroy();
    }
  });
});

describe('Red-Team Round 2 Regression Suite ([P1-1..P1-4, P2-1])', () => {
  type R2Listener = (ev?: unknown) => void;

  function createR2Dom() {
    class R2El {
      readonly tagName: string;
      readonly ownerDocument: R2Doc;
      id = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      textContent = '';
      innerHTML = '';
      parentElement: R2El | null = null;
      children: R2El[] = [];
      dataset: Record<string, string> = {};
      style: Record<string, unknown> & {
        setProperty: (k: string, v: string) => void;
        removeProperty: (k: string) => void;
      } = {
        display: '',
        transform: '',
        color: '',
        fontWeight: '',
        borderColor: '',
        alignItems: '',
        gap: '',
        setProperty(k: string, v: string) {
          this[k] = v;
        },
        removeProperty(k: string) {
          delete this[k];
        },
      };
      private classes = new Set<string>();
      private listeners = new Map<string, R2Listener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => c && this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: R2Doc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: R2El): R2El {
        if (child.parentElement) {
          child.remove();
        }
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: R2El[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: R2El[]): void {
        for (const c of this.children) {
          c.parentElement = null;
        }
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) {
          this.parentElement.children.splice(idx, 1);
        }
        this.parentElement = null;
      }
      blur(): void {}
      closest(_sel: string): R2El | null {
        return null;
      }
      querySelector(_sel: string): R2El | null {
        return null;
      }
      addEventListener(type: string, fn: R2Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      removeEventListener(type: string, fn: R2Listener): void {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) {
          fn({ stopPropagation: () => {} });
        }
      }
      findAll(pred: (el: R2El) => boolean): R2El[] {
        const out: R2El[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())]
          .filter(Boolean)
          .join(' ');
      }
    }

    class R2Doc {
      defaultView = {
        addEventListener: () => {},
        removeEventListener: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      };
      head: R2El;
      private byId = new Map<string, R2El>();
      constructor() {
        this.head = new R2El(this, 'head');
      }
      getElementById(id: string): R2El | null {
        return this.byId.get(id) ?? null;
      }
      querySelector(_sel: string): R2El | null {
        return null;
      }
      createElement(tag: string): R2El {
        const el = new R2El(this, tag);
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

    const doc = new R2Doc();
    const root = new R2El(doc, 'div');
    return { doc, root };
  }

  it('[P1-1] WickBarUI stack update preserves active pulse and updates badge/cap in-place, while structural changes rebuild slots', () => {
    const { root } = createR2Dom();
    const clicked: { slotIndex: number; stacks: number | null }[] = [];
    const wickBar = new WickBarUI({
      onSlotClick: (slotIndex, wick) => {
        clicked.push({ slotIndex, stacks: wick ? wick.stacks : null });
      },
    });
    wickBar.mount(root as unknown as HTMLElement);
    try {
      wickBar.update({
        wicks: [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 1 }],
      });
      const slot0 = root.findAll((el) => el.classList.contains('iw-wick-slot'))[0]!;
      expect(slot0).toBeDefined();
      const initialBadge = slot0.findAll((el) => el.classList.contains('iw-wick-stack-badge'))[0]!;
      expect(initialBadge.textContent).toBe('×1');
      expect(initialBadge.classList.contains('is-capped')).toBe(false);

      // Start an active pulse on slot 0
      wickBar.pulseSlot(0, '×1.08', 'mul_mult');
      expect(slot0.classList.contains('is-pulsing')).toBe(true);
      expect(slot0.findAll((el) => el.classList.contains('iw-wick-pulse-float'))).toHaveLength(1);

      // Update stacks 1 -> 2 while pulsing: slot DOM node & active pulse MUST survive, badge updates in-place
      wickBar.update({
        wicks: [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 2 }],
      });
      const slot0After = root.findAll((el) => el.classList.contains('iw-wick-slot'))[0]!;
      expect(slot0After).toBe(slot0);
      expect(slot0After.classList.contains('is-pulsing')).toBe(true);
      const floats = slot0After.findAll((el) => el.classList.contains('iw-wick-pulse-float'));
      expect(floats).toHaveLength(1);
      expect(floats[0]!.textContent).toBe('×1.08');
      const badgeAfter = slot0After.findAll((el) => el.classList.contains('iw-wick-stack-badge'))[0]!;
      expect(badgeAfter.textContent).toBe('×2');
      expect(badgeAfter.classList.contains('is-capped')).toBe(false);

      // Click after in-place stack update passes fresh WickState (stacks === 2)
      slot0After.click();
      expect(clicked).toEqual([{ slotIndex: 0, stacks: 2 }]);

      // Reach maxStacks cap for wick_bagua_lantern (14 * 0.08 = 1.12 >= max 1.12): in-place capped class & title
      wickBar.update({
        wicks: [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 14 }],
      });
      expect(slot0After.classList.contains('is-pulsing')).toBe(true);
      expect(badgeAfter.textContent).toBe('×14 满');
      expect(badgeAfter.classList.contains('is-capped')).toBe(true);
      expect(badgeAfter.title).toBe('层数收益已达上限');

      // Transition stacks >0 -> 0 -> >0 preserves pulse cleanly
      wickBar.update({
        wicks: [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 0 }],
      });
      expect(slot0After.classList.contains('is-pulsing')).toBe(true);
      expect(slot0After.findAll((el) => el.classList.contains('iw-wick-stack-badge'))).toHaveLength(0);

      wickBar.update({
        wicks: [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 3 }],
      });
      expect(slot0After.classList.contains('is-pulsing')).toBe(true);
      const recreatedBadge = slot0After.findAll((el) =>
        el.classList.contains('iw-wick-stack-badge'),
      )[0]!;
      expect(recreatedBadge.textContent).toBe('×3');
      expect(recreatedBadge.classList.contains('is-capped')).toBe(false);

      // Changing wick ID / order MUST still rebuild slots
      wickBar.update({
        wicks: [
          { id: 'wick_gleaner', sect: 'misc', stacks: 5 },
          { id: 'wick_bagua_lantern', sect: 'misc', stacks: 3 },
        ],
      });
      const rebuiltSlots = root.findAll((el) => el.classList.contains('iw-wick-slot'));
      expect(rebuiltSlots[0]).not.toBe(slot0);
      expect(rebuiltSlots[0]!.findAll((el) => el.classList.contains('iw-wick-name'))[0]!.textContent).toBe(
        WICKS_BY_ID.wick_gleaner!.name,
      );
      expect(rebuiltSlots[1]!.findAll((el) => el.classList.contains('iw-wick-name'))[0]!.textContent).toBe(
        WICKS_BY_ID.wick_bagua_lantern!.name,
      );
    } finally {
      wickBar.destroy();
    }
  });

  it('[P1-2] computeScoreAnimationPlan keeps fusion frame and maps duplicate/inactive wicks via real wickSlotIndex', () => {
    const fixedRng: Rng = {
      next: () => 0.5,
      nextInt: (min: number, _max: number) => min,
      nextFloat: (min: number, _max: number) => min,
      chance: () => false,
      pick: <T>(items: readonly T[]) => items[0]!,
      shuffle: <T>(items: T[]) => items,
      getState: () => 0,
      setState: () => undefined,
    };

    // 2a. 2-ember + 2-frost two_pair triggers ember_frost fusion frame in computeScoreAnimationPlan
    const fusionCards: readonly Card[] = [
      { id: 'f_e6a', element: 'ember', rank: 6, seal: 'none' },
      { id: 'f_e6b', element: 'ember', rank: 6, seal: 'none' },
      { id: 'f_f8a', element: 'frost', rank: 8, seal: 'none' },
      { id: 'f_f8b', element: 'frost', rank: 8, seal: 'none' },
    ];
    const fusionEval = evaluateHand(fusionCards);
    expect(fusionEval.fusionType).toBe('ember_frost');
    const fusionRes = scoreHand(fusionEval, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: fixedRng,
    });
    const fusionPlan = computeScoreAnimationPlan(fusionRes);
    expect(
      fusionPlan.frames.some(
        (f) => f.step.sourceType === 'fusion' && f.badgeText === '融合触发',
      ),
    ).toBe(true);

    // 2b. Duplicate wick_frozen_sleeve at slots 0 & 1 + 2 held frost cards => [0, 0, 1, 1] (NOT [0, 1, 0, 1])
    const dupSleeveWicks: readonly WickState[] = [
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ];
    const pairEval = evaluateHand([
      { id: 'p_e5a', element: 'ember', rank: 5, seal: 'none' },
      { id: 'p_e5b', element: 'ember', rank: 5, seal: 'none' },
    ]);
    const heldFrost: readonly Card[] = [
      { id: 'h_f3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'h_f7', element: 'frost', rank: 7, seal: 'none' },
    ];
    const dupSleeveRes = scoreHand(pairEval, {
      wicks: dupSleeveWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: heldFrost,
      rng: fixedRng,
    });
    const sleeveSteps = dupSleeveRes.steps.filter((s) => s.sourceId === 'wick_frozen_sleeve');
    expect(sleeveSteps.map((s) => (s as { wickSlotIndex?: number }).wickSlotIndex)).toEqual([
      0, 0, 1, 1,
    ]);
    const dupSleevePlan = computeScoreAnimationPlan(dupSleeveRes, dupSleeveWicks);
    const sleeveFrames = dupSleevePlan.frames.filter(
      (f) => f.step.sourceId === 'wick_frozen_sleeve',
    );
    expect(sleeveFrames.map((f) => f.wickSlotIndex)).toEqual([0, 0, 1, 1]);

    // 2c. Duplicate wick_crimson_lotus: slot 0 (stacks: 0, inactive) + slot 1 (stacks: 10, active) => ONLY slot 1!
    const dupLotusWicks: readonly WickState[] = [
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 10 },
    ];
    const dupLotusRes = scoreHand(pairEval, {
      wicks: dupLotusWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: fixedRng,
    });
    const lotusSteps = dupLotusRes.steps.filter((s) => s.sourceId === 'wick_crimson_lotus');
    expect(lotusSteps).toHaveLength(1);
    expect((lotusSteps[0] as { wickSlotIndex?: number }).wickSlotIndex).toBe(1);
    const dupLotusPlan = computeScoreAnimationPlan(dupLotusRes, dupLotusWicks);
    const lotusFrames = dupLotusPlan.frames.filter(
      (f) => f.step.sourceId === 'wick_crimson_lotus',
    );
    expect(lotusFrames).toHaveLength(1);
    expect(lotusFrames[0]!.wickSlotIndex).toBe(1);

    // 2d. Retrigger wick (wick_scorch_seal) at slot 1 also carries exact wickSlotIndex === 1
    const scorchWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
    ];
    const cinnabarPairEval = evaluateHand([
      { id: 'cp_e5a', element: 'ember', rank: 5, seal: 'cinnabar' },
      { id: 'cp_e5b', element: 'ember', rank: 5, seal: 'none' },
    ]);
    const scorchRes = scoreHand(cinnabarPairEval, {
      wicks: scorchWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: fixedRng,
    });
    const scorchSteps = scorchRes.steps.filter((s) => s.sourceId === 'wick_scorch_seal');
    expect(scorchSteps).toHaveLength(1);
    expect((scorchSteps[0] as { wickSlotIndex?: number }).wickSlotIndex).toBe(1);
    const scorchPlan = computeScoreAnimationPlan(scorchRes, scorchWicks);
    const scorchFrames = scorchPlan.frames.filter((f) => f.step.sourceId === 'wick_scorch_seal');
    expect(scorchFrames).toHaveLength(1);
    expect(scorchFrames[0]!.wickSlotIndex).toBe(1);
  });

  it('[P1-3] betterHandHint & computeBuildReadyHandCue align judgment, ratio, and HandUI rendering with extraCasts', () => {
    // 3a. Selected hand has extraCasts: 1 (effective = 2×) vs candidate flush (extraCasts: 0):
    //     naive flush / pair >= 2.0, yet real flush / (pair * 2) < 1.5
    const testPairEchoWick: WickDefinition = {
      id: 'wick_test_pair_echo',
      name: '回响试芯',
      sect: 'misc',
      rarity: 'uncommon',
      category: 'rule_changer',
      price: 20,
      shortEffect: '对子连放 +1',
      description: '测试用：打出对子时额外再施放 1 次。',
      flavor: '测试用灯芯',
      scoringRules: [
        {
          phase: 'on_score',
          condition: { handTypes: ['pair'] },
          extraCasts: 1,
        },
      ],
    };
    const customCatalog: Readonly<Record<string, WickDefinition>> = {
      ...WICKS_BY_ID,
      [testPairEchoWick.id]: testPairEchoWick,
    };
    const frostPlusEchoWicks: readonly WickState[] = [
      { id: testPairEchoWick.id, sect: 'misc', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostEchoHand: readonly Card[] = [
      { id: 'fe_f8a', element: 'frost', rank: 8, seal: 'none' },
      { id: 'fe_f8b', element: 'frost', rank: 8, seal: 'none' },
      { id: 'fe_f2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'fe_f3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'fe_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'fe_e4', element: 'ember', rank: 4, seal: 'none' },
    ];
    const pairWithEchoPreview = computeHandPreview(frostEchoHand, [0, 1], {
      wicks: frostPlusEchoWicks,
      wickCatalog: customCatalog,
      manualLevels: { pair: 10 },
    })!;
    expect(pairWithEchoPreview.extraCasts).toBe(1);
    expect(pairWithEchoPreview.isBuildMismatch).toBe(true);
    expect(pairWithEchoPreview.betterHandHint).not.toBeNull();
    const hintA = pairWithEchoPreview.betterHandHint!;
    const currentEffectiveA =
      pairWithEchoPreview.estimatedScore * (1 + pairWithEchoPreview.extraCasts);
    const bestEffectiveA = hintA.estimatedBestScore!;
    // Confirm naive single-cast ratio would have been >= 2.0 while real effective ratio is < 1.5
    expect(bestEffectiveA / pairWithEchoPreview.estimatedScore).toBeGreaterThanOrEqual(2.0);
    expect(bestEffectiveA / currentEffectiveA).toBeGreaterThan(1.0);
    expect(bestEffectiveA / currentEffectiveA).toBeLessThan(1.5);
    expect(hintA.scoreRatioVsCurrent).toBe(
      Number((bestEffectiveA / Math.max(1, currentEffectiveA)).toFixed(1)),
    );

    // 3b. Real wick_heaven_drum (straight extraCasts: 1): Lv.2 thunder pair single-cast (820) > Lv.1 straight single-cast (798),
    //     yet straight ×2 effective (1596) beats pair by >= 1.5×!
    const drumWicks: readonly WickState[] = [
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
    ];
    const drumHand: readonly Card[] = [
      { id: 'dh_t2a', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'dh_t2b', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'dh_t6', element: 'thunder', rank: 6, seal: 'none' },
      { id: 'dh_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'dh_s8', element: 'shadow', rank: 8, seal: 'none' },
      { id: 'dh_f9', element: 'frost', rank: 9, seal: 'none' },
      { id: 'dh_e10', element: 'ember', rank: 10, seal: 'none' },
    ];
    const drumPairPreview = computeHandPreview(drumHand, [0, 1], {
      wicks: drumWicks,
      manualLevels: { pair: 2 },
    })!;
    expect(drumPairPreview.isBuildMismatch).toBe(true);
    expect(drumPairPreview.betterHandHint).not.toBeNull();
    const hintB = drumPairPreview.betterHandHint!;
    expect(hintB.handType).toBe('straight');
    expect(hintB.estimatedBestScore!).toBeLessThan(drumPairPreview.estimatedScore);
    expect(hintB.estimatedBestExtraCasts).toBe(1);
    expect(hintB.estimatedBestEffectiveScore).toBe(hintB.estimatedBestScore! * 2);
    expect(hintB.scoreRatioVsCurrent).toBe(
      Number((hintB.estimatedBestEffectiveScore! / drumPairPreview.estimatedScore).toFixed(1)),
    );
    expect(hintB.scoreRatioVsCurrent).toBeGreaterThanOrEqual(1.5);

    // 3c. isMashHighCard with real wick_double_echo (two_pair extraCasts: 1) also uses effective output
    const echoWicks: readonly WickState[] = [
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    ];
    const echoHand: readonly Card[] = [
      { id: 'ec_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'ec_f4', element: 'frost', rank: 4, seal: 'none' },
      { id: 'ec_t7', element: 'thunder', rank: 7, seal: 'none' },
      { id: 'ec_s7', element: 'shadow', rank: 7, seal: 'none' },
      { id: 'ec_e2', element: 'ember', rank: 2, seal: 'none' },
    ];
    const mashEchoPreview = computeHandPreview(echoHand, [4], { wicks: echoWicks })!;
    expect(mashEchoPreview.betterHandHint?.handType).toBe('two_pair');
    expect(mashEchoPreview.betterHandHint?.estimatedBestExtraCasts).toBe(1);
    expect(mashEchoPreview.betterHandHint?.estimatedBestEffectiveScore).toBe(
      mashEchoPreview.betterHandHint!.estimatedBestScore! * 2,
    );
    expect(mashEchoPreview.betterHandHint?.scoreRatioVsCurrent).toBe(
      Number(
        (
          mashEchoPreview.betterHandHint!.estimatedBestEffectiveScore! /
          Math.max(1, mashEchoPreview.estimatedScore)
        ).toFixed(1),
      ),
    );

    // 3d. Idle computeBuildReadyHandCue + HandUI rendering for wick_heaven_drum ready straight
    const readyCue = computeBuildReadyHandCue(drumHand, drumWicks, WICKS_BY_ID, SECTS, {
      wicks: drumWicks,
      manualLevels: { pair: 2 },
    })!;
    expect(readyCue).not.toBeNull();
    expect(readyCue.handType).toBe('straight');
    expect(readyCue.extraCasts).toBe(1);
    expect(readyCue.estimatedEffectiveScore).toBe(readyCue.estimatedScore! * 2);

    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: drumHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: drumWicks,
        manualLevels: { pair: 2 },
      });
      // Idle ribbon renders effective score + 连放×2
      const readyHintEl = root.findAll((el) => el.classList.contains('iw-build-ready-hint'))[0]!;
      expect(readyHintEl).toBeDefined();
      expect(readyHintEl.textContent).toContain('连放×2');
      expect(readyHintEl.textContent).toContain(
        readyCue.estimatedEffectiveScore!.toLocaleString('en-US'),
      );

      // Select Lv.2 thunder pair [0, 1]: hint pill renders effective retrigger output & ratio
      const cards = root.findAll((el) => el.classList.contains('iw-card'));
      cards[0]!.click();
      cards[1]!.click();
      const hintPill = root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))[0]!;
      expect(hintPill).toBeDefined();
      expect(hintPill.textContent).toContain(
        `≈${hintB.estimatedBestEffectiveScore}（连放×2，${hintB.scoreRatioVsCurrent}×分）`,
      );
    } finally {
      handUI.destroy();
    }
  });

  it('[P1-4] InkwickCombatOverlay forwards allHandBaseMultBonus from state.hand to HudUI [Tab] drawer', () => {
    const { root } = createR2Dom();
    const overlay = new InkwickCombatOverlay();
    overlay.mount(root as unknown as HTMLElement);
    try {
      overlay.update({
        hud: {
          night: 2,
          remainingSeconds: 45,
          hp: 90,
          maxHp: 100,
          dashCharges: 2,
          inkDrops: 25,
          walkerId: 'lantern_bearer',
          manualLevels: { pair: 2 },
        },
        hand: {
          hand: SAMPLE_HAND.slice(0, 5),
          drawPileCount: 20,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
          allHandBaseMultBonus: 1,
        },
        wickBar: { wicks: [] },
      });

      overlay.hud.toggleBuildDrawer(true);
      const drawer = root.findAll((el) => el.classList.contains('iw-build-drawer'))[0]!;
      expect(drawer).toBeDefined();
      const text = drawer.allText();
      expect(text).toContain('赤月焚纸');
      expect(text).toContain('30×4');
      expect(text).toContain('132');

      // Explicit hud.allHandBaseMultBonus: 0 still overrides hand.allHandBaseMultBonus: 1
      overlay.update({
        hud: {
          night: 2,
          remainingSeconds: 44,
          hp: 90,
          maxHp: 100,
          dashCharges: 2,
          inkDrops: 25,
          walkerId: 'lantern_bearer',
          manualLevels: { pair: 2 },
          allHandBaseMultBonus: 0,
        },
        hand: {
          hand: SAMPLE_HAND.slice(0, 5),
          drawPileCount: 20,
          discardPileCount: 0,
          drawProgress: 0.2,
          castCooldownRemaining: 0,
          allHandBaseMultBonus: 1,
        },
        wickBar: { wicks: [] },
      });
      const textOverride = drawer.allText();
      expect(textOverride).not.toContain('赤月焚纸');
      expect(textOverride).toContain('30×3');
      expect(textOverride).toContain('99');
    } finally {
      overlay.destroy();
    }
  });

  it('[P2-1] computeHandPreview hasGlazeRisk respects MIN_DECK_SIZE_FOR_GLAZE_SHATTER (5)', () => {
    expect(MIN_DECK_SIZE_FOR_GLAZE_SHATTER).toBe(5);
    const glazeHand: readonly Card[] = [
      { id: 'gz_e7a', element: 'ember', rank: 7, seal: 'glaze' },
      { id: 'gz_e7b', element: 'ember', rank: 7, seal: 'none' },
      { id: 'gz_f3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'gz_t5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'gz_s9', element: 'shadow', rank: 9, seal: 'none' },
    ];
    const deck5 = glazeHand.slice(0, 5);
    const deck4 = glazeHand.slice(0, 4);
    const deck6: readonly Card[] = [
      ...glazeHand,
      { id: 'gz_e2', element: 'ember', rank: 2, seal: 'none' },
    ];

    const previewDeck5 = computeHandPreview(glazeHand, [0, 1], { deckCards: deck5 })!;
    expect(previewDeck5.hasGlazeRisk).toBe(false);

    const previewDeck4 = computeHandPreview(glazeHand, [0, 1], { deckCards: deck4 })!;
    expect(previewDeck4.hasGlazeRisk).toBe(false);

    const previewDeck6 = computeHandPreview(glazeHand, [0, 1], { deckCards: deck6 })!;
    expect(previewDeck6.hasGlazeRisk).toBe(true);

    // Omitting deckCards keeps backward-compatible risk warning
    const previewNoDeck = computeHandPreview(glazeHand, [0, 1])!;
    expect(previewNoDeck.hasGlazeRisk).toBe(true);
  });

  it('流派听牌牌库余张听口数 + 死听过滤 + 非构筑对子/两对防拆牌 + 一键「保核过牌」闭环', () => {
    const mkCard = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // --- 1. 牌库余张听口数（严格扣除当前手牌 ID）覆盖四大流派 ---
    // 1a. 霜门同素：手牌 4 霜 + 牌库总计 10 霜（含手牌 4 霜） -> 扣除手牌后 deckOutCount === 6
    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostHand: readonly Card[] = [
      mkCard('fh_f7a', 'frost', 7),
      mkCard('fh_f7b', 'frost', 7),
      mkCard('fh_f3', 'frost', 3),
      mkCard('fh_f9', 'frost', 9),
      mkCard('fh_e2', 'ember', 2),
      mkCard('fh_t5', 'thunder', 5),
    ];
    const frostFullDeck: readonly Card[] = [
      ...frostHand,
      mkCard('dk_f1', 'frost', 1),
      mkCard('dk_f2', 'frost', 2),
      mkCard('dk_f4', 'frost', 4),
      mkCard('dk_f5', 'frost', 5),
      mkCard('dk_f6', 'frost', 6),
      mkCard('dk_f10', 'frost', 10),
      mkCard('dk_e8', 'ember', 8),
      mkCard('dk_s4', 'shadow', 4),
    ];
    const frostNear = computeBuildNearReadyCue(
      frostHand,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      frostFullDeck,
    )!;
    expect(frostNear).not.toBeNull();
    expect(frostNear.targetHandName).toBe('同元素');
    expect(frostNear.deckOutCount).toBe(6);
    expect(frostNear.holdCardIds).toEqual(['fh_f7a', 'fh_f7b', 'fh_f3', 'fh_f9']);
    expect(frostNear.cycleCardIds).toEqual(['fh_e2', 'fh_t5']);

    // 1b. 雷门顺子：3-4-5-6 两头听，牌库剩余 3 张 2 点 + 2 张 7 点（外加手牌内已有的牌被扣除）-> deckOutCount === 5
    const thunderWicks: readonly WickState[] = [
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const openStraightHand: readonly Card[] = [
      mkCard('st_t3', 'thunder', 3),
      mkCard('st_f4', 'frost', 4),
      mkCard('st_e5', 'ember', 5),
      mkCard('st_s6a', 'shadow', 6),
      mkCard('st_e6b', 'ember', 6),
      mkCard('st_s9', 'shadow', 9),
    ];
    const openStraightDeck: readonly Card[] = [
      ...openStraightHand,
      mkCard('dk_e2', 'ember', 2),
      mkCard('dk_f2', 'frost', 2),
      mkCard('dk_t2', 'thunder', 2),
      mkCard('dk_s7', 'shadow', 7),
      mkCard('dk_f7', 'frost', 7),
      mkCard('dk_e8', 'ember', 8), // 非听口
      mkCard('dk_s1', 'shadow', 1), // 非听口
    ];
    const straightNear = computeBuildNearReadyCue(
      openStraightHand,
      thunderWicks,
      WICKS_BY_ID,
      SECTS,
      openStraightDeck,
    )!;
    expect(straightNear).not.toBeNull();
    expect(straightNear.targetHandName).toBe('顺子');
    expect(straightNear.deckOutCount).toBe(5);
    expect(straightNear.holdCardIds).toHaveLength(4);
    expect(straightNear.cycleCardIds).not.toContain('st_t3');
    expect(straightNear.cycleCardIds).not.toContain('st_f4');
    expect(straightNear.cycleCardIds).not.toContain('st_e5');

    // 卡张 3-4-6-7 仅认 5 点（且若 0 雷牌在手，仅认雷 5）
    const pure2ThunderWicks: readonly WickState[] = [
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
    ];
    const gutshotNoThunderHand: readonly Card[] = [
      mkCard('gs_e3', 'ember', 3),
      mkCard('gs_f4', 'frost', 4),
      mkCard('gs_s6', 'shadow', 6),
      mkCard('gs_e7', 'ember', 7),
      mkCard('gs_f10', 'frost', 10),
    ];
    const gutshotDeckWithBound: readonly Card[] = [
      ...gutshotNoThunderHand,
      mkCard('dk_t5', 'thunder', 5), // 满足绑定雷元素 -> 有效听口
      mkCard('dk_e5', 'ember', 5), // 非雷牌，无法满足 2雷绑定顺子 -> 不计入听口
    ];
    const gutshotBoundCue = computeBuildNearReadyCue(
      gutshotNoThunderHand,
      pure2ThunderWicks,
      WICKS_BY_ID,
      SECTS,
      gutshotDeckWithBound,
    )!;
    expect(gutshotBoundCue).not.toBeNull();
    expect(gutshotBoundCue.deckOutCount).toBe(1);

    // 1c. 影门三条 & 葫芦：单对 7 计剩余 7 点；两对 7+4 听葫芦计剩余 7 与 4 点
    const shadowWicks: readonly WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
    ];
    const tripsHand: readonly Card[] = [
      mkCard('tr_s7', 'shadow', 7),
      mkCard('tr_e7', 'ember', 7),
      mkCard('tr_f2', 'frost', 2),
      mkCard('tr_t9', 'thunder', 9),
    ];
    const tripsDeck: readonly Card[] = [
      ...tripsHand,
      mkCard('dk_f7', 'frost', 7),
      mkCard('dk_t7', 'thunder', 7),
      mkCard('dk_e4', 'ember', 4),
    ];
    const tripsCue = computeBuildNearReadyCue(
      tripsHand,
      shadowWicks,
      WICKS_BY_ID,
      SECTS,
      tripsDeck,
    )!;
    expect(tripsCue).not.toBeNull();
    expect(tripsCue.targetHandName).toBe('三条');
    expect(tripsCue.deckOutCount).toBe(2);

    const fullHouseNearHand: readonly Card[] = [
      mkCard('fh2_s7', 'shadow', 7),
      mkCard('fh2_e7', 'ember', 7),
      mkCard('fh2_f4', 'frost', 4),
      mkCard('fh2_t4', 'thunder', 4),
      mkCard('fh2_e2', 'ember', 2),
      mkCard('fh2_f9', 'frost', 9),
    ];
    const fullHouseDeck: readonly Card[] = [
      ...fullHouseNearHand,
      mkCard('dk_f7b', 'frost', 7),
      mkCard('dk_t7b', 'thunder', 7),
      mkCard('dk_s4b', 'shadow', 4),
      mkCard('dk_e10', 'ember', 10),
    ];
    const fhCue = computeBuildNearReadyCue(
      fullHouseNearHand,
      shadowWicks,
      WICKS_BY_ID,
      SECTS,
      fullHouseDeck,
    )!;
    expect(fhCue).not.toBeNull();
    expect(fhCue.targetHandName).toBe('葫芦');
    expect(fhCue.deckOutCount).toBe(3); // 2 张 7 + 1 张 4
    expect(fhCue.holdCardIds).toEqual(['fh2_s7', 'fh2_e7', 'fh2_f4', 'fh2_t4']);
    expect(fhCue.cycleCardIds).toEqual(['fh2_e2', 'fh2_f9']);

    // 1d. 并蒂双色融合（2烬 + 1霜）：精准统计牌库剩余可补齐蒸汽爆的霜牌听口数
    const steamWicks: readonly WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ];
    const steam2Ember1FrostHand: readonly Card[] = [
      mkCard('sf_e5a', 'ember', 5),
      mkCard('sf_e5b', 'ember', 5),
      mkCard('sf_f8', 'frost', 8),
      mkCard('sf_t2', 'thunder', 2),
      mkCard('sf_s9', 'shadow', 9),
    ];
    const steamDeck: readonly Card[] = [
      ...steam2Ember1FrostHand,
      mkCard('dk_f8a', 'frost', 8),
      mkCard('dk_f8b', 'frost', 8),
      mkCard('dk_f3', 'frost', 3), // 非 8 点，常规 2+2 两对不计入
      mkCard('dk_e8', 'ember', 8), // 非霜牌，不计入
    ];
    const steamCue = computeBuildNearReadyCue(
      steam2Ember1FrostHand,
      steamWicks,
      WICKS_BY_ID,
      SECTS,
      steamDeck,
    )!;
    expect(steamCue).not.toBeNull();
    expect(steamCue.targetHandName).toBe('两对·蒸汽爆');
    expect(steamCue.deckOutCount).toBe(2);
    expect(steamCue.holdCardIds).toEqual(['sf_e5a', 'sf_e5b', 'sf_f8']);
    expect(steamCue.cycleCardIds).toEqual(['sf_t2', 'sf_s9']);

    // 全牌计分（泼墨全收）下，2烬 + 1霜 任意剩余霜牌均可补齐蒸汽爆（扣除手牌 sf_f8 后余 3 张霜牌）
    const steamAllScoreWicks: readonly WickState[] = [
      ...steamWicks,
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
    ];
    const steamAllScoreCue = computeBuildNearReadyCue(
      steam2Ember1FrostHand,
      steamAllScoreWicks,
      WICKS_BY_ID,
      SECTS,
      steamDeck,
    )!;
    expect(steamAllScoreCue).not.toBeNull();
    expect(steamAllScoreCue.deckOutCount).toBe(3);

    // --- 2. 死听过滤（deckOutCount === 0 绝不误导玩家守牌） ---
    // 2a. 霜门：牌库余张无任何霜牌（4 霜全在手牌里） -> 返回 null
    const deadFrostDeck: readonly Card[] = [
      ...frostHand,
      mkCard('df_e1', 'ember', 1),
      mkCard('df_t9', 'thunder', 9),
      mkCard('df_s6', 'shadow', 6),
    ];
    expect(
      computeBuildNearReadyCue(frostHand, frostWicks, WICKS_BY_ID, SECTS, deadFrostDeck),
    ).toBeNull();

    // 2b. 雷门顺子：牌库剩余无任何 2/7 点 -> 返回 null
    const deadStraightDeck: readonly Card[] = [
      ...openStraightHand,
      mkCard('ds_e1', 'ember', 1),
      mkCard('ds_f8', 'frost', 8),
      mkCard('ds_t10', 'thunder', 10),
    ];
    expect(
      computeBuildNearReadyCue(openStraightHand, thunderWicks, WICKS_BY_ID, SECTS, deadStraightDeck),
    ).toBeNull();

    // 2c. 影门三条：牌库剩余无 7 点 -> 返回 null
    const deadTripsDeck: readonly Card[] = [
      ...tripsHand,
      mkCard('dt_f3', 'frost', 3),
      mkCard('dt_t8', 'thunder', 8),
    ];
    expect(
      computeBuildNearReadyCue(tripsHand, shadowWicks, WICKS_BY_ID, SECTS, deadTripsDeck),
    ).toBeNull();

    // 2d. 混搭构筑死听自动切活听：断桥雪同素 0 余张 -> 自动跳过死听并切到仍有余张的雷顺子
    const hybridWicks: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const hybridHand: readonly Card[] = [
      mkCard('hy_f3', 'frost', 3),
      mkCard('hy_f4', 'frost', 4),
      mkCard('hy_f5', 'frost', 5),
      mkCard('hy_t6', 'thunder', 6),
      mkCard('hy_e9', 'ember', 9),
    ];
    const hybridDeck: readonly Card[] = [
      ...hybridHand,
      mkCard('hy_dk_e7', 'ember', 7), // 顺子活听（无霜牌 -> 同素死听）
      mkCard('hy_dk_s2', 'shadow', 2),
    ];
    const hybridCue = computeBuildNearReadyCue(
      hybridHand,
      hybridWicks,
      WICKS_BY_ID,
      SECTS,
      hybridDeck,
    )!;
    expect(hybridCue).not.toBeNull();
    expect(hybridCue.targetHandName).toBe('顺子');
    expect(hybridCue.deckOutCount).toBe(2);

    // --- 3. 非构筑对子/两对拆听牌预警 + cycleCardIds 严格避核避琉璃/优先墨封 ---
    // 3a. 霜同素：4 霜（含一对霜7）+ 2 普通杂牌 + 1 琉璃杂牌 -> 选 [frost 7, frost 7] 对子必报拆听，
    //     且 cycleCardIds 严选 [ember 2, thunder 5]、跳过琉璃牌、与 holdCardIds 零交集！
    const frostWithGlazeHand: readonly Card[] = [
      ...frostHand,
      mkCard('fh_s8_glaze', 'shadow', 8, 'glaze'),
    ];
    const frostPairBreak = computeHandPreview(frostWithGlazeHand, [0, 1], {
      wicks: frostWicks,
      deckCards: [...frostFullDeck, mkCard('fh_s8_glaze', 'shadow', 8, 'glaze')],
    })!;
    expect(frostPairBreak.handType).toBe('pair');
    expect(frostPairBreak.breaksNearReadyDraw).toBe('同元素');
    expect(frostPairBreak.nearReadyHoldCardIds).toEqual(['fh_f7a', 'fh_f7b', 'fh_f3', 'fh_f9']);
    expect(frostPairBreak.nearReadyCycleCardIds).toEqual(['fh_e2', 'fh_t5']);
    expect(frostPairBreak.nearReadyDeckOutCount).toBe(6);
    expect(
      frostPairBreak.nearReadyCycleCardIds!.some((id) =>
        frostPairBreak.nearReadyHoldCardIds!.includes(id),
      ),
    ).toBe(false);

    // 墨封杂牌优先于普通杂牌进入过牌推荐
    const frostWithInkSealHand: readonly Card[] = [
      ...frostHand,
      mkCard('fh_s6_ink', 'shadow', 6, 'ink_seal'),
      mkCard('fh_s9_glaze', 'shadow', 9, 'glaze'),
    ];
    const frostInkCue = computeBuildNearReadyCue(
      frostWithInkSealHand,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      frostFullDeck,
    )!;
    expect(frostInkCue.cycleCardIds[0]).toBe('fh_s6_ink');
    expect(frostInkCue.cycleCardIds).toEqual(['fh_s6_ink', 'fh_e2', 'fh_t5']);
    expect(frostInkCue.cycleCardIds).not.toContain('fh_s9_glaze');

    // --- 4. 雷顺子 & 并蒂双色融合：非构筑对子拆听精准报警 ---
    // 4a. 雷顺子 3-4-5-6 + 6 + 9，选 [6, 6] 对子 -> breaksNearReadyDraw === '顺子'
    const thunderPairBreak = computeHandPreview(openStraightHand, [3, 4], {
      wicks: thunderWicks,
      deckCards: openStraightDeck,
    })!;
    expect(thunderPairBreak.handType).toBe('pair');
    expect(thunderPairBreak.breaksNearReadyDraw).toBe('顺子');
    expect(thunderPairBreak.nearReadyDeckOutCount).toBe(5);
    expect(thunderPairBreak.nearReadyCycleCardIds!.length).toBeGreaterThan(0);

    // 4b. 并蒂双色融合（2烬 + 1霜），选 [ember 5, ember 5] 非融合对子 -> breaksNearReadyDraw 含「蒸汽爆」与「两对」
    const steamPairBreak = computeHandPreview(steam2Ember1FrostHand, [0, 1], {
      wicks: steamWicks,
      deckCards: steamDeck,
    })!;
    expect(steamPairBreak.handType).toBe('pair');
    expect(steamPairBreak.fusionType).toBeNull();
    expect(steamPairBreak.breaksNearReadyDraw).toContain('蒸汽爆');
    expect(steamPairBreak.breaksNearReadyDraw).toContain('两对');
    expect(steamPairBreak.nearReadyHoldCardIds).toEqual(['sf_e5a', 'sf_e5b', 'sf_f8']);
    expect(steamPairBreak.nearReadyCycleCardIds).toEqual(['sf_t2', 'sf_s9']);
    expect(steamPairBreak.nearReadyDeckOutCount).toBe(2);

    // 4c. 影门葫芦听牌，选 [shadow 7, ember 7] 对子 -> breaksNearReadyDraw === '葫芦'
    const fhPairBreak = computeHandPreview(fullHouseNearHand, [0, 1], {
      wicks: shadowWicks,
      deckCards: fullHouseDeck,
    })!;
    expect(fhPairBreak.handType).toBe('pair');
    expect(fhPairBreak.breaksNearReadyDraw).toBe('葫芦');
    expect(fhPairBreak.nearReadyCycleCardIds).toEqual(['fh2_e2', 'fh2_f9']);
    expect(fhPairBreak.nearReadyDeckOutCount).toBe(3);

    // --- 5. HandUI DOM 闭环：库余听口胶囊 + 一键「保核过牌」/「改选过牌杂牌」+ 「✓ 保核过牌」+ §7 卫生 ---
    const { doc, root } = createR2Dom();
    const onCast = vi.fn();
    let latestPreview: ReturnType<typeof computeHandPreview> = null;
    const handUI = new HandUI({
      bindGlobalContextMenu: false,
      onCast,
      onPreviewChange: (p) => {
        latestPreview = p;
      },
    });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const pushFrostState = (deckCards: readonly Card[]) => {
        handUI.update({
          hand: frostHand,
          handLimit: 8,
          drawPileCount: Math.max(0, deckCards.length - frostHand.length),
          discardPileCount: 0,
          drawProgress: 0.25,
          castCooldownRemaining: 0,
          wicks: frostWicks,
          deckCards,
          nightNumber: 4,
        });
      };

      // 5a. 空选听牌态：显示「库余 6 张 · 听成 ≈ ...（...×现打）」(.iw-hand-outs-pill) 与 [data-action="select-cycle-cards"]「保核过牌（2杂）」
      pushFrostState(frostFullDeck);
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      const outsPill = ribbon.findAll((el) => el.classList.contains('iw-hand-outs-pill'))[0]!;
      expect(outsPill).toBeDefined();
      expect(outsPill.textContent).toMatch(/^库余 6 张 · 听成 ≈ [\d,]+（[\d.]+×现打）$/);
      const idleCycleBtn = ribbon.findAll((el) => el.dataset.action === 'select-cycle-cards')[0]!;
      expect(idleCycleBtn).toBeDefined();
      expect(idleCycleBtn.classList.contains('iw-hand-cycle-btn')).toBe(true);
      expect(idleCycleBtn.textContent).toBe('保核过牌（2杂）');

      // 5b. 点击「保核过牌（2杂）」：精准选中 ['fh_e2', 'fh_t5']（绝不自动施放），显示「✓ 保核过牌」且 breaksNearReadyDraw === null
      idleCycleBtn.click();
      expect(onCast).not.toHaveBeenCalled();
      expect(handUI.getSelectedHandIndices()).toEqual([4, 5]);
      expect(latestPreview).not.toBeNull();
      expect(latestPreview!.breaksNearReadyDraw).toBeNull();
      const preservePill = ribbon.findAll((el) => el.classList.contains('iw-hand-preserve-pill'))[0]!;
      expect(preservePill).toBeDefined();
      expect(preservePill.textContent).toBe('✓ 保核过牌 · 留4核等摸');
      expect(ribbon.findAll((el) => el.classList.contains('iw-preview-break-pill'))).toHaveLength(0);

      // 5c. 改选 [frost 7, frost 7] 非构筑对子：弹出「⚠ 拆散「同元素」听牌 · 库余 6 张 · 听成 ≈ ...（...×现打）」+「改选过牌杂牌」
      handUI.clearSelection();
      const cards = root.findAll((el) => el.classList.contains('iw-card'));
      cards[0]!.click();
      cards[1]!.click();
      expect(handUI.getSelectedHandIndices()).toEqual([0, 1]);
      const breakPill = ribbon.findAll((el) => el.classList.contains('iw-preview-break-pill'))[0]!;
      expect(breakPill).toBeDefined();
      expect(breakPill.textContent).toMatch(
        /^⚠ 拆散「同元素」听牌 · 库余 6 张 · 听成 ≈ [\d,]+（[\d.]+×现打）$/,
      );
      const escapeCycleBtn = ribbon.findAll((el) => el.dataset.action === 'select-cycle-cards')[0]!;
      expect(escapeCycleBtn).toBeDefined();
      expect(escapeCycleBtn.textContent).toBe('改选过牌杂牌');

      // 点击「改选过牌杂牌」：立刻脱离拆牌态，切至安全杂牌 [4, 5] 并亮起「✓ 保核过牌」
      escapeCycleBtn.click();
      expect(onCast).not.toHaveBeenCalled();
      expect(handUI.getSelectedHandIndices()).toEqual([4, 5]);
      expect(ribbon.findAll((el) => el.classList.contains('iw-preview-break-pill'))).toHaveLength(0);
      expect(
        ribbon.findAll((el) => el.classList.contains('iw-hand-preserve-pill'))[0]?.textContent,
      ).toBe('✓ 保核过牌 · 留4核等摸');

      // 5d. 牌库余张实时变化：减少 3 张霜牌后 previewKey 自动刷新为「库余 3 张 · 听成 ≈ ...」；清零后自动隐去死听条
      handUI.clearSelection();
      const smallerFrostDeck = frostFullDeck.filter(
        (c) => c.id !== 'dk_f1' && c.id !== 'dk_f2' && c.id !== 'dk_f4',
      );
      pushFrostState(smallerFrostDeck);
      expect(
        ribbon.findAll((el) => el.classList.contains('iw-hand-outs-pill'))[0]?.textContent,
      ).toMatch(/^库余 3 张 · 听成 ≈ [\d,]+（[\d.]+×现打）$/);
      pushFrostState(deadFrostDeck);
      expect(ribbon.classList.contains('is-build-near')).toBe(false);
      expect(ribbon.classList.contains('is-empty')).toBe(true);

      // 5e. 安全与 §7 样式红线：零动态 innerHTML、零英文枚举泄漏、新增 CSS 零 vw/vh 与零红橙
      pushFrostState(frostFullDeck);
      const previewNodes = ribbon.findAll(() => true);
      expect(previewNodes.every((el) => el.innerHTML === '')).toBe(true);
      expect(ribbon.allText()).not.toMatch(
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|ink_seal|glaze)\b/i,
      );
      const injectedCss = doc.head.allText();
      expect(injectedCss).not.toMatch(/\d+(vw|vh)\b/i);
      for (const selector of [
        '.iw-preview-break-pill',
        '.iw-hand-outs-pill',
        '.iw-hand-cycle-btn',
      ]) {
        const escaped = selector.replace('.', '\\.');
        const match = injectedCss.match(new RegExp(`${escaped}[^{]*\\{[^}]*\\}`))?.[0] ?? '';
        expect(match.length).toBeGreaterThan(0);
        expect(match).not.toMatch(/#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
    } finally {
      handUI.destroy();
    }
  });

  // =========================================================================
  // Round 26 严审（bcee8b05）3×P1 + 2×P2 & 红队第 3 轮（8f3b3c46）P2-6 先测后修 TDD 复现测试
  // =========================================================================
  it('[R26-P1-1] 保核过牌 ↔ 非构筑两对/三条零乒乓 + 怪兽四条不误报拆听', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const shadowWicks: readonly WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
    ];
    const fullHouseNearHand: readonly Card[] = [
      mk('pp_s7', 'shadow', 7),
      mk('pp_e7', 'ember', 7),
      mk('pp_f4', 'frost', 4),
      mk('pp_t4', 'thunder', 4),
      mk('pp_e2', 'ember', 2),
      mk('pp_f9', 'frost', 9),
    ];
    const fullHouseDeck: readonly Card[] = [
      ...fullHouseNearHand,
      mk('pp_dk_f7', 'frost', 7),
      mk('pp_dk_t7', 'thunder', 7),
      mk('pp_dk_s4', 'shadow', 4),
    ];
    const fhCyclePreview = computeHandPreview(fullHouseNearHand, [4, 5], {
      wicks: shadowWicks,
      deckCards: fullHouseDeck,
    })!;
    expect(fhCyclePreview.betterHandHint).toBeNull();
    expect(fhCyclePreview.breaksNearReadyDraw).toBeNull();
    expect(fhCyclePreview.nearReadyHoldCardIds).toEqual(['pp_s7', 'pp_e7', 'pp_f4', 'pp_t4']);
    const fhTwoPairBreak = computeHandPreview(fullHouseNearHand, [0, 1, 2, 3], {
      wicks: shadowWicks,
      deckCards: fullHouseDeck,
    })!;
    expect(fhTwoPairBreak.handType).toBe('two_pair');
    expect(fhTwoPairBreak.breaksNearReadyDraw).toBe('葫芦');

    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostWithTwoPairHand: readonly Card[] = [
      mk('fp_f3', 'frost', 3),
      mk('fp_f5', 'frost', 5),
      mk('fp_f7', 'frost', 7),
      mk('fp_f9', 'frost', 9),
      mk('fp_e7', 'ember', 7),
      mk('fp_t3', 'thunder', 3),
      mk('fp_s2', 'shadow', 2),
    ];
    const frostDeckWithOuts: readonly Card[] = [
      ...frostWithTwoPairHand,
      mk('fp_dk_f1', 'frost', 1),
      mk('fp_dk_f2', 'frost', 2),
    ];
    const frostCycleNoTwoPair = computeHandPreview(frostWithTwoPairHand, [4, 5, 6], {
      wicks: frostWicks,
      deckCards: frostDeckWithOuts,
    })!;
    expect(frostCycleNoTwoPair.betterHandHint).toBeNull();
    expect(frostCycleNoTwoPair.breaksNearReadyDraw).toBeNull();
    expect(frostCycleNoTwoPair.nearReadyHoldCardIds).toEqual(['fp_f3', 'fp_f5', 'fp_f7', 'fp_f9']);

    const frostWithTripsHand: readonly Card[] = [
      mk('ft_f7a', 'frost', 7),
      mk('ft_f7b', 'frost', 7),
      mk('ft_f3', 'frost', 3),
      mk('ft_f9', 'frost', 9),
      mk('ft_e7', 'ember', 7),
      mk('ft_t2', 'thunder', 2),
    ];
    const frostCycleNoTrips = computeHandPreview(frostWithTripsHand, [4, 5], {
      wicks: frostWicks,
      deckCards: [...frostWithTripsHand, mk('ft_dk_f4', 'frost', 4)],
    })!;
    expect(frostCycleNoTrips.betterHandHint).toBeNull();
    expect(frostCycleNoTrips.breaksNearReadyDraw).toBeNull();

    const frostWithQuadsHand: readonly Card[] = [
      mk('fq_f7', 'frost', 7),
      mk('fq_e7', 'ember', 7),
      mk('fq_t7', 'thunder', 7),
      mk('fq_s7', 'shadow', 7),
      mk('fq_f3', 'frost', 3),
      mk('fq_f5', 'frost', 5),
      mk('fq_f9', 'frost', 9),
    ];
    const frostQuadsPreview = computeHandPreview(frostWithQuadsHand, [0, 1, 2, 3], {
      wicks: frostWicks,
      deckCards: [...frostWithQuadsHand, mk('fq_dk_f2', 'frost', 2)],
    })!;
    expect(frostQuadsPreview.handType).toBe('four_of_a_kind');
    expect(frostQuadsPreview.breaksNearReadyDraw).toBeNull();
  });

  it('[R26-P1-2] 泼墨全收（allCardsScore）2+2 已齐融合不误报差 1 张，且 4a 文案对齐融合', () => {
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });
    const allInSteamWicks: readonly WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
    ];
    const already2Plus2Hand: readonly Card[] = [
      mk('ai_e2', 'ember', 2),
      mk('ai_e5', 'ember', 5),
      mk('ai_f8', 'frost', 8),
      mk('ai_f3', 'frost', 3),
      mk('ai_t9', 'thunder', 9),
    ];
    const already2Plus2Deck: readonly Card[] = [
      ...already2Plus2Hand,
      mk('ai_dk_f1', 'frost', 1),
      mk('ai_dk_e9', 'ember', 9),
    ];
    expect(
      computeBuildNearReadyCue(
        already2Plus2Hand,
        allInSteamWicks,
        WICKS_BY_ID,
        SECTS,
        already2Plus2Deck,
      ),
    ).toBeNull();

    const steamPair1FrostHand: readonly Card[] = [
      mk('ap_e5a', 'ember', 5),
      mk('ap_e5b', 'ember', 5),
      mk('ap_f8', 'frost', 8),
      mk('ap_t2', 'thunder', 2),
      mk('ap_s9', 'shadow', 9),
    ];
    const steamAllInCue = computeBuildNearReadyCue(
      steamPair1FrostHand,
      allInSteamWicks,
      WICKS_BY_ID,
      SECTS,
      [...steamPair1FrostHand, mk('ap_dk_f3', 'frost', 3)],
    )!;
    expect(steamAllInCue).not.toBeNull();
    expect(steamAllInCue.targetHandName).toBe('融合·蒸汽爆');
    expect(steamAllInCue.missingSummary).not.toContain('两对');
  });

  it('[R26-P1-3] 单芯早期构筑（冰裂 / 并蒂雷火炉）选拆核非构筑对子必须触发拆听预警', () => {
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });
    const singleIceCrackWicks: readonly WickState[] = [
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const singleFrostHand: readonly Card[] = [
      mk('si_f7a', 'frost', 7),
      mk('si_f7b', 'frost', 7),
      mk('si_f3', 'frost', 3),
      mk('si_f9', 'frost', 9),
      mk('si_e2', 'ember', 2),
      mk('si_t5', 'thunder', 5),
    ];
    const singleIceCrackBreak = computeHandPreview(singleFrostHand, [0, 1], {
      wicks: singleIceCrackWicks,
      deckCards: [...singleFrostHand, mk('si_dk_f1', 'frost', 1), mk('si_dk_f6', 'frost', 6)],
    })!;
    expect(singleIceCrackBreak.handType).toBe('pair');
    expect(singleIceCrackBreak.breaksNearReadyDraw).toBe('同元素');
    expect(singleIceCrackBreak.nearReadyHoldCardIds).toEqual(['si_f7a', 'si_f7b', 'si_f3', 'si_f9']);
    expect(singleIceCrackBreak.nearReadyCycleCardIds).toEqual(['si_e2', 'si_t5']);

    const singleDualEtWicks: readonly WickState[] = [
      { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
    ];
    const singleDualEtHand: readonly Card[] = [
      mk('se_e5a', 'ember', 5),
      mk('se_e5b', 'ember', 5),
      mk('se_t8', 'thunder', 8),
      mk('se_f2', 'frost', 2),
      mk('se_s9', 'shadow', 9),
    ];
    const singleDualEtBreak = computeHandPreview(singleDualEtHand, [0, 1], {
      wicks: singleDualEtWicks,
      deckCards: [...singleDualEtHand, mk('se_dk_t8', 'thunder', 8)],
    })!;
    expect(singleDualEtBreak.breaksNearReadyDraw).toContain('雷火劫');
  });

  it('[R26-P2-1 & P2-2] 单挂双引合并全部异色同点余张，且过牌含高点墨封牌时顺带更高点普通杂牌触发墨爆', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const twinOnlyWicks: readonly WickState[] = [
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
    ];
    const twinHand: readonly Card[] = [
      mk('tw_e10', 'ember', 10),
      mk('tw_f3', 'frost', 3),
      mk('tw_t7', 'thunder', 7),
      mk('tw_s2', 'shadow', 2),
    ];
    const twinDeck: readonly Card[] = [
      ...twinHand,
      mk('tw_dk_f10', 'frost', 10),
      mk('tw_dk_t10', 'thunder', 10),
      mk('tw_dk_s10', 'shadow', 10),
    ];
    const twinCue = computeBuildNearReadyCue(twinHand, twinOnlyWicks, WICKS_BY_ID, SECTS, twinDeck)!;
    expect(twinCue).not.toBeNull();
    expect(twinCue.deckOutCount).toBe(3);
    expect(twinCue.missingSummary).toContain('异色「10点」');

    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const inkLeadHand: readonly Card[] = [
      mk('il_f1', 'frost', 1),
      mk('il_f3', 'frost', 3),
      mk('il_f5', 'frost', 5),
      mk('il_f7', 'frost', 7),
      mk('il_s9_ink', 'shadow', 9, 'ink_seal'),
      mk('il_e2', 'ember', 2),
      mk('il_t4', 'thunder', 4),
      mk('il_e10', 'ember', 10),
    ];
    const inkLeadCue = computeBuildNearReadyCue(
      inkLeadHand,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      [...inkLeadHand, mk('il_dk_f9', 'frost', 9)],
    )!;
    expect(inkLeadCue.cycleCardIds).toContain('il_s9_ink');
    expect(inkLeadCue.cycleCardIds).toContain('il_e10');
    const inkLeadIdxs = inkLeadCue.cycleCardIds.map((id) =>
      inkLeadHand.findIndex((c) => c.id === id),
    );
    const inkLeadPreview = computeHandPreview(inkLeadHand, inkLeadIdxs, {
      wicks: frostWicks,
      deckCards: [...inkLeadHand, mk('il_dk_f9', 'frost', 9)],
    })!;
    expect(inkLeadPreview.inkSealDiscardCardIds).toContain('il_s9_ink');
  });

  it('[RT3-P2-6] 双响连放：previewHeadline 与 HandUI 施放按钮副标题同步显示有效总分与「连放×2」', () => {
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });
    const doubleEchoWicks: readonly WickState[] = [
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    ];
    const twoPairHand: readonly Card[] = [
      mk('de_e5a', 'ember', 5),
      mk('de_e5b', 'ember', 5),
      mk('de_f8a', 'frost', 8),
      mk('de_f8b', 'frost', 8),
      mk('de_t2', 'thunder', 2),
    ];
    const echoPreview = computeHandPreview(twoPairHand, [0, 1, 2, 3], {
      wicks: doubleEchoWicks,
    })!;
    expect(echoPreview.extraCasts).toBe(1);
    const echoEffScore = echoPreview.estimatedScore * 2;
    expect(echoPreview.previewHeadline).toContain('×2连放');
    expect(echoPreview.previewHeadline).toContain(String(echoEffScore));

    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: twoPairHand,
        handLimit: 8,
        drawPileCount: 15,
        discardPileCount: 0,
        drawProgress: 0.4,
        castCooldownRemaining: 0,
        wicks: doubleEchoWicks,
        nightNumber: 3,
      });
      const cardEls = root.findAll((el) => el.classList.contains('iw-card'));
      cardEls[0]!.click();
      cardEls[1]!.click();
      cardEls[2]!.click();
      cardEls[3]!.click();
      const castSub = root.findAll((el) => el.classList.contains('iw-cast-btn-sub'))[0]!;
      expect(castSub.textContent).toContain(String(echoEffScore));
      expect(castSub.textContent).toContain('连放×2');
    } finally {
      handUI.destroy();
    }
  });

  it('[RT4-P1-4] 保核过牌 3 种墨封反例（全墨封顶 3 / 双同点墨封 / 1 墨封撞 2 同点普通牌）均保证选中墨封全部落入 nonScoringCards 引爆', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostCore: readonly Card[] = [
      mk('rt4_f1', 'frost', 1),
      mk('rt4_f2', 'frost', 2),
      mk('rt4_f8', 'frost', 8),
      mk('rt4_f10', 'frost', 10),
    ];
    const extraFrostOut = mk('rt4_dk_f5', 'frost', 5);

    const assertAllPickedInkExplode = (
      hand: readonly Card[],
      minExplodeCount: number,
    ): readonly string[] => {
      const cue = computeBuildNearReadyCue(
        hand,
        frostWicks,
        WICKS_BY_ID,
        SECTS,
        [...hand, extraFrostOut],
      )!;
      expect(cue).not.toBeNull();
      const pickedCards = cue.cycleCardIds.map((id) => hand.find((c) => c.id === id)!);
      expect(pickedCards.length).toBeGreaterThan(0);
      const ev = evaluateHand(pickedCards);
      const nonScoringIds = new Set(ev.nonScoringCards.map((c) => c.id));
      const pickedInks = pickedCards.filter((c) => c.seal === 'ink_seal');
      expect(pickedInks.length).toBeGreaterThanOrEqual(minExplodeCount);
      for (const inkCard of pickedInks) {
        expect(nonScoringIds.has(inkCard.id)).toBe(true);
      }
      return cue.cycleCardIds;
    };

    // 反例 A：[ink_ember_3, ink_thunder_5, ink_shadow_7, none_ember_9] -> 不得全选 3 张墨封吞掉 ink_7，须带 none_9 领衔引爆 ≥2 张墨封
    const handA: readonly Card[] = [
      ...frostCore,
      mk('ink_ember_3', 'ember', 3, 'ink_seal'),
      mk('ink_thunder_5', 'thunder', 5, 'ink_seal'),
      mk('ink_shadow_7', 'shadow', 7, 'ink_seal'),
      mk('none_ember_9', 'ember', 9, 'none'),
    ];
    const cycleA = assertAllPickedInkExplode(handA, 2);
    expect(cycleA).toContain('none_ember_9');

    // 反例 B：[ink_ember_4, ink_thunder_4, none_shadow_7, none_ember_9] -> 不得双 4 墨封凑对子导致 0/2 引爆，须引爆 ≥1 张墨封
    const handB: readonly Card[] = [
      ...frostCore,
      mk('ink_ember_4', 'ember', 4, 'ink_seal'),
      mk('ink_thunder_4', 'thunder', 4, 'ink_seal'),
      mk('none_shadow_7', 'shadow', 7, 'none'),
      mk('none_ember_9', 'ember', 9, 'none'),
    ];
    const cycleB = assertAllPickedInkExplode(handB, 1);
    expect(cycleB).toContain('none_ember_9');

    // 反例 C：[ink_ember_6, none_thunder_6, none_shadow_6, none_ember_9] -> 不得凑 6 点对子/三条吞墨封，须精确引爆 ink_ember_6
    const handC: readonly Card[] = [
      ...frostCore,
      mk('ink_ember_6', 'ember', 6, 'ink_seal'),
      mk('none_thunder_6', 'thunder', 6, 'none'),
      mk('none_shadow_6', 'shadow', 6, 'none'),
      mk('none_ember_9', 'ember', 9, 'none'),
    ];
    const cycleC = assertAllPickedInkExplode(handC, 1);
    expect(cycleC).toContain('ink_ember_6');
    expect(cycleC).toContain('none_ember_9');
  });

  it('[RT5-P1-2] 泼墨全收 4–5 张无对子 2+2 融合散牌（含 10 张扩手牌）在 buildReady / betterHandHint 中不再被误杀', () => {
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });
    const allInSteamWicks: readonly WickState[] = [
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ];
    const hand5: readonly Card[] = [
      mk('rt5_e9', 'ember', 9),
      mk('rt5_e6', 'ember', 6),
      mk('rt5_f8', 'frost', 8),
      mk('rt5_f5', 'frost', 5),
      mk('rt5_t2', 'thunder', 2),
    ];

    // 1. 空选态 computeBuildReadyHandCue 必须命中蒸汽爆融合且推荐牌包含 4 张核心牌
    const readyCue = computeBuildReadyHandCue(hand5, allInSteamWicks, WICKS_BY_ID, SECTS)!;
    expect(readyCue).not.toBeNull();
    expect(readyCue.fusionName).toBe('蒸汽爆');
    for (const coreId of ['rt5_e9', 'rt5_e6', 'rt5_f8', 'rt5_f5']) {
      expect(readyCue.recommendedCardIds).toContain(coreId);
    }

    // 2. 选中单张 [4]（雷2）调用 computeHandPreview 必须给出指向蒸汽爆融合的 betterHandHint
    const singlePreview = computeHandPreview(hand5, [4], { wicks: allInSteamWicks })!;
    expect(singlePreview).not.toBeNull();
    expect(singlePreview.betterHandHint).not.toBeNull();
    expect(singlePreview.betterHandHint!.isFusion).toBe(true);
    expect(singlePreview.betterHandHint!.fusionName).toBe('蒸汽爆');
    for (const coreId of ['rt5_e9', 'rt5_e6', 'rt5_f8', 'rt5_f5']) {
      expect(singlePreview.betterHandHint!.recommendedCardIds).toContain(coreId);
    }

    // 3. 10 张扩手牌走 scanStructuredHandCandidates 路径：无对子/无顺子/无同素，含 2烬+2霜仍能命中蒸汽爆
    const hand10: readonly Card[] = [
      mk('rt5_10_e9', 'ember', 9),
      mk('rt5_10_e6', 'ember', 6),
      mk('rt5_10_f8', 'frost', 8),
      mk('rt5_10_f5', 'frost', 5),
      mk('rt5_10_t1a', 'thunder', 1),
      mk('rt5_10_t1b', 'thunder', 1),
      mk('rt5_10_t4', 'thunder', 4),
      mk('rt5_10_s2a', 'shadow', 2),
      mk('rt5_10_s2b', 'shadow', 2),
      mk('rt5_10_s10', 'shadow', 10),
    ];
    const readyCue10 = computeBuildReadyHandCue(hand10, allInSteamWicks, WICKS_BY_ID, SECTS)!;
    expect(readyCue10).not.toBeNull();
    expect(readyCue10.fusionName).toBe('蒸汽爆');
    for (const coreId of ['rt5_10_e9', 'rt5_10_e6', 'rt5_10_f8', 'rt5_10_f5']) {
      expect(readyCue10.recommendedCardIds).toContain(coreId);
    }
  });

  // =========================================================================
  // Track 1 TDD 回归：构筑规则 excludesPairFusion 真 Bug + N10+ 手牌提示蜡封/高阶诀谱实分择优
  // =========================================================================
  it('[BugFix] matchesSinglePreferredRule 同时声明 fusionTypes 与 excludesPairFusion:true 时严格拦截 1+1 对子融合', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const regularOnlySteamRule: readonly PreferredSectRule[] = [
      {
        handTypes: new Set(),
        prefersFusion: true,
        boundElement: null,
        fusionTypes: ['ember_frost'],
        excludesPairFusion: true,
      },
    ];

    // 1. 常规 1+1 对子融合（isPairFusion: true, scoringCards.length = 2）必须被拦截
    const pairFusionEv = evaluateHand([mk('pf_e7', 'ember', 7), mk('pf_f7', 'frost', 7)], {
      allowPairFusion: true,
    });
    expect(pairFusionEv.fusionType).toBe('ember_frost');
    expect(pairFusionEv.spell.mode === 'fusion' && pairFusionEv.spell.isPairFusion).toBe(true);
    expect(matchesAnyPreferredRule(pairFusionEv, regularOnlySteamRule)).toBe(false);

    // 2. 双引 + 泼墨全收（allCardsScore: true）下 1+1 对子融合虽然 scoringCards.length = 4，仍带 isPairFusion: true，必须被拦截
    const allInPairFusionEv = evaluateHand(
      [
        mk('apf_e7', 'ember', 7),
        mk('apf_f7', 'frost', 7),
        mk('apf_t3', 'thunder', 3),
        mk('apf_s9', 'shadow', 9),
      ],
      { allowPairFusion: true, allCardsScore: true },
    );
    expect(allInPairFusionEv.fusionType).toBe('ember_frost');
    expect(allInPairFusionEv.scoringCards).toHaveLength(4);
    expect(allInPairFusionEv.spell.mode === 'fusion' && allInPairFusionEv.spell.isPairFusion).toBe(
      true,
    );
    expect(matchesAnyPreferredRule(allInPairFusionEv, regularOnlySteamRule)).toBe(false);

    // 3. 常规 2+2 蒸汽爆融合（scoringCards.length = 4, 非 isPairFusion）正常放行
    const regularFusionEv = evaluateHand([
      mk('rf_e7a', 'ember', 7),
      mk('rf_e7b', 'ember', 7),
      mk('rf_f9a', 'frost', 9),
      mk('rf_f9b', 'frost', 9),
    ]);
    expect(regularFusionEv.fusionType).toBe('ember_frost');
    expect(matchesAnyPreferredRule(regularFusionEv, regularOnlySteamRule)).toBe(true);

    // 4. 端到端校验：自定义仅限常规融合的定系灯芯，deriveBuildTargetDetails 产出 fusionTypes + excludesPairFusion 规则并拦截 1+1 对子融合
    const regularOnlySteamWick: WickDefinition = {
      id: 'wick_test_regular_steam',
      name: '试炼正统蒸汽芯',
      sect: 'misc',
      rarity: 'rare',
      category: 'conditional',
      price: 30,
      shortEffect: '仅常规2+2蒸汽爆×1.6',
      description: '仅常规 2+2 蒸汽爆融合生效（不吃双引 1+1 对子融合）。',
      flavor: '测试用',
      scoringRules: [
        {
          phase: 'on_score',
          condition: {
            requiresFusion: true,
            fusionOrigin: 'regular',
            fusionTypes: ['ember_frost'],
          },
          mulMult: 1.6,
        },
      ],
    };
    const customCatalog: Readonly<Record<string, WickDefinition>> = {
      ...WICKS_BY_ID,
      [regularOnlySteamWick.id]: regularOnlySteamWick,
    };
    const details = deriveBuildTargetDetails(
      [{ id: regularOnlySteamWick.id, sect: 'misc', stacks: 0 }],
      customCatalog,
      SECTS,
    )!;
    expect(details).not.toBeNull();
    expect(matchesAnyPreferredRule(pairFusionEv, details.rules)).toBe(false);
    expect(matchesAnyPreferredRule(regularFusionEv, details.rules)).toBe(true);
  });

  it('[Track1-T1] 蜡封优先：N14 5霜（含青瓷脆，flush Lv.12）computeBuildReadyHandCue 选中琉璃+朱砂高分同素并展示 sealHighlightLabel', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const n14FrostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
    ];
    const hand10: readonly Card[] = [
      mk('f10', 'frost', 10, 'none'),
      mk('f9', 'frost', 9, 'none'),
      mk('f8', 'frost', 8, 'none'),
      mk('f7', 'frost', 7, 'none'),
      mk('f5', 'frost', 5, 'none'),
      mk('f3g', 'frost', 3, 'glaze'),
      mk('f2c', 'frost', 2, 'cinnabar'),
      mk('e6', 'ember', 6, 'none'),
      mk('t4', 'thunder', 4, 'none'),
      mk('s3', 'shadow', 3, 'none'),
    ];
    const previewCtx = {
      wicks: n14FrostWicks,
      manualLevels: { flush: 12 },
      nightNumber: 14,
      isBossNight: true,
      effectiveMaxHandSize: 10,
    };

    const plainFlushPreview = computeHandPreview(hand10, [0, 1, 2, 3, 4], previewCtx)!;
    const readyCue = computeBuildReadyHandCue(
      hand10,
      n14FrostWicks,
      WICKS_BY_ID,
      SECTS,
      previewCtx,
    )!;

    expect(readyCue).not.toBeNull();
    expect(readyCue.handType).toBe('flush');
    expect(readyCue.recommendedCardIds).toHaveLength(5);
    expect(readyCue.recommendedCardIds).toContain('f3g');
    expect(readyCue.recommendedCardIds).toContain('f2c');
    expect(readyCue.estimatedEffectiveScore!).toBeGreaterThan(
      plainFlushPreview.estimatedScore * 1.5,
    );
    expect(readyCue.sealHighlightLabel).toBeDefined();
    expect(readyCue.sealHighlightLabel).toContain('琉璃');
    expect(readyCue.sealHighlightLabel).toContain('朱砂');

    // HandUI 空选条优雅展示蜡封标签，0 动态 innerHTML、0 英文枚举泄漏
    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: hand10,
        handLimit: 10,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: n14FrostWicks,
        manualLevels: { flush: 12 },
        nightNumber: 14,
        isBossNight: true,
      });
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.allText()).toContain(readyCue.sealHighlightLabel!);
      expect(ribbon.allText()).not.toMatch(
        /\b(glaze|cinnabar|gold_wax|ink_seal|flush|straight_flush|frost|ember|thunder|shadow)\b/i,
      );
      expect(ribbon.findAll(() => true).every((el) => el.innerHTML === '')).toBe(true);
    } finally {
      handUI.destroy();
    }
  });

  it('[Track1-T2] 高诀谱实分择优：同源高阶继承下五条/同素顺子反超，非同源倒挂下三条 Lv.14 压过葫芦 Lv.1（含 <=8 与 >8 扩手）', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // 2a. [BAL-CARDS-02] 同源继承反超：影刻三条 Lv.14 下，five_of_a_kind Lv.1 继承 Lv.14 严格反超三条 Lv.14
    const shadowWicks: readonly WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
    ];
    const shadowHand7: readonly Card[] = [
      mk('sh_10a', 'shadow', 10),
      mk('sh_10b', 'shadow', 10),
      mk('sh_10c', 'shadow', 10),
      mk('sh_10d', 'shadow', 10),
      mk('sh_10e', 'shadow', 10),
      mk('sh_9a', 'shadow', 9),
      mk('sh_9b', 'shadow', 9),
    ];
    const shadowLevels = {
      three_of_a_kind: 14,
      full_house: 1,
      four_of_a_kind: 1,
      five_of_a_kind: 1,
    } as const;
    const shadowCtx = {
      wicks: shadowWicks,
      manualLevels: shadowLevels,
      nightNumber: 14,
      isBossNight: true,
    };

    const tripsPreview = computeHandPreview(shadowHand7, [0, 1, 2], shadowCtx)!;
    const quadsPreview = computeHandPreview(shadowHand7, [0, 1, 2, 3], shadowCtx)!;
    const quintsPreview = computeHandPreview(shadowHand7, [0, 1, 2, 3, 4], shadowCtx)!;
    expect(quintsPreview.level).toBe(14);
    expect(quintsPreview.ownLevel).toBe(1);
    expect(quintsPreview.inheritedFrom).toBe('three_of_a_kind');
    expect(quintsPreview.estimatedScore).toBeGreaterThan(quadsPreview.estimatedScore);
    expect(quadsPreview.estimatedScore).toBeGreaterThan(tripsPreview.estimatedScore);

    const shadowCue7 = computeBuildReadyHandCue(
      shadowHand7,
      shadowWicks,
      WICKS_BY_ID,
      SECTS,
      shadowCtx,
    )!;
    expect(shadowCue7).not.toBeNull();
    expect(shadowCue7.handType).toBe('five_of_a_kind');
    expect(shadowCue7.recommendedCardIds).toHaveLength(5);
    expect(shadowCue7.estimatedEffectiveScore).toBe(quintsPreview.estimatedScore);

    // 10 张扩手路径同样选继承反超后的 five_of_a_kind
    const shadowHand10: readonly Card[] = [
      ...shadowHand7,
      mk('sh_e2', 'ember', 2),
      mk('sh_f4', 'frost', 4),
      mk('sh_t6', 'thunder', 6),
    ];
    const shadowCue10 = computeBuildReadyHandCue(shadowHand10, shadowWicks, WICKS_BY_ID, SECTS, {
      ...shadowCtx,
      effectiveMaxHandSize: 10,
    })!;
    expect(shadowCue10).not.toBeNull();
    expect(shadowCue10.handType).toBe('five_of_a_kind');
    expect(shadowCue10.recommendedCardIds).toHaveLength(5);

    // 2b. [BAL-CARDS-02] 同源继承反超：霜流 flush Lv.12 vs straight_flush Lv.1，顺同素继承 Lv.12 严格反超同素
    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
    ];
    const frostHand6: readonly Card[] = [
      mk('sf_f10', 'frost', 10),
      mk('sf_f9', 'frost', 9),
      mk('sf_f8', 'frost', 8),
      mk('sf_f7', 'frost', 7),
      mk('sf_f6', 'frost', 6),
      mk('sf_f2', 'frost', 2),
    ];
    const frostCtx = {
      wicks: frostWicks,
      manualLevels: { flush: 12, straight_flush: 1 },
      nightNumber: 14,
      isBossNight: true,
    };
    const sfPreview = computeHandPreview(frostHand6, [0, 1, 2, 3, 4], frostCtx)!;
    const flushPreview = computeHandPreview(frostHand6, [0, 1, 2, 3, 5], frostCtx)!;
    expect(sfPreview.handType).toBe('straight_flush');
    expect(sfPreview.level).toBe(12);
    expect(sfPreview.ownLevel).toBe(1);
    expect(sfPreview.inheritedFrom).toBe('flush');
    expect(flushPreview.handType).toBe('flush');
    expect(sfPreview.estimatedScore).toBeGreaterThan(flushPreview.estimatedScore * 2);

    const frostCue6 = computeBuildReadyHandCue(
      frostHand6,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      frostCtx,
    )!;
    expect(frostCue6).not.toBeNull();
    expect(frostCue6.handType).toBe('straight_flush');
    expect(frostCue6.estimatedEffectiveScore).toBe(sfPreview.estimatedScore);

    const frostHand10: readonly Card[] = [
      ...frostHand6,
      mk('sf_e3', 'ember', 3),
      mk('sf_t4', 'thunder', 4),
      mk('sf_s5', 'shadow', 5),
      mk('sf_e1', 'ember', 1),
    ];
    const frostCue10 = computeBuildReadyHandCue(frostHand10, frostWicks, WICKS_BY_ID, SECTS, {
      ...frostCtx,
      effectiveMaxHandSize: 10,
    })!;
    expect(frostCue10).not.toBeNull();
    expect(frostCue10.handType).toBe('straight_flush');
    expect(frostCue10.estimatedEffectiveScore).toBeGreaterThan(flushPreview.estimatedScore * 2);

    // 2c. 真实非同源诀谱倒挂：three_of_a_kind Lv.14 vs full_house Lv.1（葫芦不继承三条），实分择优仍正确推荐三条（含 <=8 与 >8 扩手）
    const nonLineageHand7: readonly Card[] = [
      mk('nl_s10a', 'shadow', 10),
      mk('nl_s10b', 'shadow', 10),
      mk('nl_s10c', 'shadow', 10),
      mk('nl_s9a', 'shadow', 9),
      mk('nl_s9b', 'shadow', 9),
      mk('nl_e2', 'ember', 2),
      mk('nl_f4', 'frost', 4),
    ];
    const nlTrips = computeHandPreview(nonLineageHand7, [0, 1, 2], shadowCtx)!;
    const nlFullHouse = computeHandPreview(nonLineageHand7, [0, 1, 2, 3, 4], shadowCtx)!;
    expect(nlFullHouse.handType).toBe('full_house');
    expect(nlFullHouse.level).toBe(1);
    expect(nlFullHouse.inheritedFrom).toBeUndefined();
    expect(nlTrips.estimatedScore).toBeGreaterThan(nlFullHouse.estimatedScore * 2);

    const nlCue7 = computeBuildReadyHandCue(
      nonLineageHand7,
      shadowWicks,
      WICKS_BY_ID,
      SECTS,
      shadowCtx,
    )!;
    expect(nlCue7).not.toBeNull();
    expect(nlCue7.handType).toBe('three_of_a_kind');
    expect(nlCue7.recommendedCardIds).toHaveLength(3);
    expect(nlCue7.estimatedEffectiveScore).toBe(nlTrips.estimatedScore);

    const nonLineageHand10: readonly Card[] = [
      ...nonLineageHand7,
      mk('nl_t6', 'thunder', 6),
      mk('nl_e7', 'ember', 7),
      mk('nl_f8', 'frost', 8),
    ];
    const nlCue10 = computeBuildReadyHandCue(nonLineageHand10, shadowWicks, WICKS_BY_ID, SECTS, {
      ...shadowCtx,
      effectiveMaxHandSize: 10,
    })!;
    expect(nlCue10).not.toBeNull();
    expect(nlCue10.handType).toBe('three_of_a_kind');
    expect(nlCue10.recommendedCardIds).toHaveLength(3);
  });

  it('[Track1-T3] 选中素纸同素触发「蜡封优化改选」提示（增益>=15%），选中最优蜡封同素后 betterHandHint 为 null', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const n14FrostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
    ];
    const hand10: readonly Card[] = [
      mk('f10', 'frost', 10, 'none'),
      mk('f9', 'frost', 9, 'none'),
      mk('f8', 'frost', 8, 'none'),
      mk('f7', 'frost', 7, 'none'),
      mk('f5', 'frost', 5, 'none'),
      mk('f3g', 'frost', 3, 'glaze'),
      mk('f2c', 'frost', 2, 'cinnabar'),
      mk('e6', 'ember', 6, 'none'),
      mk('t4', 'thunder', 4, 'none'),
      mk('s3', 'shadow', 3, 'none'),
    ];
    const previewCtx = {
      wicks: n14FrostWicks,
      manualLevels: { flush: 12 },
      nightNumber: 14,
      isBossNight: true,
      effectiveMaxHandSize: 10,
    };

    // 1. 玩家手动选中 5 张素纸霜 [0,1,2,3,4] -> 返回指向含 f3g+f2c 同素的 betterHandHint，增益 >= 15%
    const plainPreview = computeHandPreview(hand10, [0, 1, 2, 3, 4], previewCtx)!;
    expect(plainPreview.handType).toBe('flush');
    expect(plainPreview.isBuildMismatch).toBe(false);
    expect(plainPreview.betterHandHint).not.toBeNull();
    const hint = plainPreview.betterHandHint!;
    expect(hint.handType).toBe('flush');
    expect(hint.recommendedCardIds).toBeDefined();
    expect(hint.recommendedCardIds).toContain('f3g');
    expect(hint.recommendedCardIds).toContain('f2c');
    expect(hint.estimatedBestEffectiveScore!).toBeGreaterThanOrEqual(
      plainPreview.estimatedScore * (1 + plainPreview.extraCasts) * 1.15,
    );

    // 2. 选用 recommendedCardIds 后实分大涨且 betterHandHint 为 null（零自相矛盾、零死循环）
    const optIndices = hint.recommendedCardIds!.map((id) => hand10.findIndex((c) => c.id === id));
    const optPreview = computeHandPreview(hand10, optIndices, previewCtx)!;
    expect(optPreview.handType).toBe('flush');
    expect(optPreview.estimatedScore).toBeGreaterThan(plainPreview.estimatedScore * 1.5);
    expect(optPreview.betterHandHint).toBeNull();

    // 3. HandUI DOM 闭环：手动点 5 素纸 -> 亮优化提示且不报乱按衰减 -> 点改选按钮切至最优蜡封同素 -> 提示消失
    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: hand10,
        handLimit: 10,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: n14FrostWicks,
        manualLevels: { flush: 12 },
        nightNumber: 14,
        isBossNight: true,
      });
      const cards = root.findAll((el) => el.classList.contains('iw-card'));
      for (let i = 0; i < 5; i++) cards[i]!.click();

      const hintPill = root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))[0];
      expect(hintPill).toBeDefined();
      const castSub = root.findAll((el) => el.classList.contains('iw-cast-btn-sub'))[0]!;
      expect(castSub.textContent).not.toContain('衰减');
      const swapBtn = root.findAll((el) => el.classList.contains('iw-preview-swap-btn'))[0]!;
      expect(swapBtn).toBeDefined();
      swapBtn.click();

      // 改选后选中最优蜡封同素，优化提示立即消失
      expect(root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))).toHaveLength(0);
      const selectedIds = handUI.getSelectedHandIndices().map((idx) => hand10[idx]!.id);
      expect(selectedIds).toContain('f3g');
      expect(selectedIds).toContain('f2c');
    } finally {
      handUI.destroy();
    }
  });

  it('[R7-TrackA-P1-1] 点数/元素排序下推荐器与 HandUI 共享视觉排序：零自推荐死循环、空选/实选预估分严格一致且 setSortMode 立即刷新', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // 原始入牌序：朱砂(+4倍)在左、琉璃(×1.5)在右；切 rank/element 后反转为琉璃在左、朱砂在右（12 vs 10，差 20% >= 15%）
    const hand5: readonly Card[] = [
      mk('p1_f2c', 'frost', 2, 'cinnabar'),
      mk('p1_f4', 'frost', 4, 'none'),
      mk('p1_f6', 'frost', 6, 'none'),
      mk('p1_f8', 'frost', 8, 'none'),
      mk('p1_f10g', 'frost', 10, 'glaze'),
    ];
    // 9 张扩手版本（覆盖 >8 张 scanStructuredHandCandidates / emitCandidate 路径），另附 1 张冗余低点霜 3 防止降档误推
    const hand9: readonly Card[] = [
      ...hand5,
      mk('p1_f3', 'frost', 3, 'none'),
      mk('p1_e5', 'ember', 5, 'none'),
      mk('p1_t7', 'thunder', 7, 'none'),
      mk('p1_s9', 'shadow', 9, 'none'),
    ];
    const frostBuildWicks: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
    ];

    // 1. 0 灯芯 Lv.1 同元素：rank 与 element 下按视觉序 [4,3,2,1,0] 选中全部 5 张，绝不自推荐同一组牌
    const drawPreview0 = computeHandPreview(hand5, [0, 1, 2, 3, 4], { sortMode: 'draw_order' })!;
    for (const mode of ['rank', 'element'] as const) {
      const sortedPreview = computeHandPreview(hand5, [4, 3, 2, 1, 0], { sortMode: mode })!;
      expect(sortedPreview.handType).toBe('flush');
      expect(sortedPreview.estimatedScore).toBeLessThan(drawPreview0.estimatedScore);
      expect(sortedPreview.betterHandHint).toBeNull();

      // 即使调用方直接传入未重排下标 [0,1,2,3,4] 并指定 sortMode，也应按同一视觉比较器结算且零自推荐
      const unsortedInputPreview = computeHandPreview(hand5, [0, 1, 2, 3, 4], { sortMode: mode })!;
      expect(unsortedInputPreview.estimatedScore).toBe(sortedPreview.estimatedScore);
      expect(unsortedInputPreview.betterHandHint).toBeNull();

      // >8 扩手路径：选中最优 5 张 [f10g,f8,f6,f4,f2c]，neither 自推荐 nor 降档换入 f3
      const sortedPreview9 = computeHandPreview(hand9, [4, 3, 2, 1, 0], {
        sortMode: mode,
        effectiveMaxHandSize: 9,
      })!;
      expect(sortedPreview9.betterHandHint).toBeNull();
    }

    // 1b. 同卡牌 ID 集合排除护栏：即便未传 sortMode（默认 draw_order）而手工传入倒序下标 [4,3,2,1,0]，也不得自推荐同一组 5 张牌
    const reversedInDraw = computeHandPreview(hand5, [4, 3, 2, 1, 0])!;
    expect(reversedInDraw.betterHandHint).toBeNull();

    // 2. 构筑空选 computeBuildReadyHandCue 的 estimatedScore 与按 sortMode 选中这 5 张的 computeHandPreview 严格相等（<=8 与 >8）
    const drawCue5 = computeBuildReadyHandCue(hand5, frostBuildWicks, WICKS_BY_ID, SECTS, {
      wicks: frostBuildWicks,
      sortMode: 'draw_order',
    })!;
    const drawBuildPreview5 = computeHandPreview(hand5, [0, 1, 2, 3, 4], {
      wicks: frostBuildWicks,
      sortMode: 'draw_order',
    })!;
    expect(drawCue5.estimatedScore).toBe(drawBuildPreview5.estimatedScore);

    for (const mode of ['rank', 'element'] as const) {
      const cue5 = computeBuildReadyHandCue(hand5, frostBuildWicks, WICKS_BY_ID, SECTS, {
        wicks: frostBuildWicks,
        sortMode: mode,
      })!;
      const preview5 = computeHandPreview(hand5, [4, 3, 2, 1, 0], {
        wicks: frostBuildWicks,
        sortMode: mode,
      })!;
      expect(cue5.estimatedScore).toBeLessThan(drawCue5.estimatedScore!);
      expect(cue5.estimatedScore).toBe(preview5.estimatedScore);
      expect(preview5.betterHandHint).toBeNull();

      const cue9 = computeBuildReadyHandCue(hand9, frostBuildWicks, WICKS_BY_ID, SECTS, {
        wicks: frostBuildWicks,
        effectiveMaxHandSize: 9,
        sortMode: mode,
      })!;
      const preview9 = computeHandPreview(hand9, [4, 3, 2, 1, 0], {
        wicks: frostBuildWicks,
        effectiveMaxHandSize: 9,
        sortMode: mode,
      })!;
      expect(cue9.estimatedScore).toBe(preview9.estimatedScore);
      expect(preview9.betterHandHint).toBeNull();
    }

    // 3. HandUI DOM：切换 setSortMode('rank') 立即刷新空选预估分；点选后分数一致且无自推荐提示
    const rankCue5 = computeBuildReadyHandCue(hand5, frostBuildWicks, WICKS_BY_ID, SECTS, {
      wicks: frostBuildWicks,
      sortMode: 'rank',
    })!;
    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: hand5,
        handLimit: 8,
        drawPileCount: 12,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: frostBuildWicks,
      });
      const readyHintBefore = root.findAll((el) => el.classList.contains('iw-build-ready-hint'))[0]!;
      expect(readyHintBefore.textContent).toContain(
        `≈ ${drawCue5.estimatedScore!.toLocaleString('en-US')}`,
      );

      handUI.setSortMode('rank');
      const readyHintAfter = root.findAll((el) => el.classList.contains('iw-build-ready-hint'))[0]!;
      expect(readyHintAfter.textContent).toContain(
        `≈ ${rankCue5.estimatedScore!.toLocaleString('en-US')}`,
      );
      expect(readyHintAfter.textContent).not.toContain(
        `≈ ${drawCue5.estimatedScore!.toLocaleString('en-US')}`,
      );

      // 一键选中推荐 5 张 -> 实算分与空选预估分严格相等，且绝不弹出自推荐提示
      root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]!.click();
      const approxEl = root.findAll((el) => el.classList.contains('iw-approx-score'))[0]!;
      expect(approxEl.textContent).toBe(String(rankCue5.estimatedScore));
      expect(root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))).toHaveLength(0);

      // 再切 element 排序 -> 同样零自推荐
      handUI.setSortMode('element');
      expect(root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))).toHaveLength(0);
    } finally {
      handUI.destroy();
    }
  });

  it('[R7-TrackA-P2-1] 牌面分更低但法伤>=15%（275 vs 249/336 融合两对）：HandUI 显式展示法伤增幅，严禁裸≈249与英文泄漏', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // 场景 A：0 灯芯 Lv.1 霜两对 [霜10,霜10,霜8,霜8]（finalScore=275, spellDamage=261, ×0.95）
    // vs 同手牌 霜雷破融合两对 [霜10,霜10,雷5,雷5]（finalScore=249, spellDamage=336, ×1.35, 法伤比 336/261 ≈ 1.29 -> 1.3×伤）
    const frostHand: readonly Card[] = [
      mk('p2_f10a', 'frost', 10),
      mk('p2_f10b', 'frost', 10),
      mk('p2_f8a', 'frost', 8),
      mk('p2_f8b', 'frost', 8),
      mk('p2_t5a', 'thunder', 5),
      mk('p2_t5b', 'thunder', 5),
    ];

    const frostPreview = computeHandPreview(frostHand, [0, 1, 2, 3])!;
    expect(frostPreview.handType).toBe('two_pair');
    expect(frostPreview.estimatedScore).toBe(275);
    expect(frostPreview.estimatedSpellDamage).toBe(261);
    expect(frostPreview.betterHandHint).not.toBeNull();
    const frostHint = frostPreview.betterHandHint!;
    expect(frostHint.handType).toBe('two_pair');
    expect(frostHint.isFusion).toBe(true);
    expect(frostHint.fusionName).toBe('霜雷破');
    expect(frostHint.estimatedBestScore).toBe(249);
    expect(frostHint.spellDamageRatio).toBeDefined();
    expect(frostHint.spellDamageRatio!).toBeGreaterThanOrEqual(1.15);
    expect(frostHint.recommendedSpellMultiplier).toBe(1.35);

    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: frostHand,
        handLimit: 8,
        drawPileCount: 12,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
      });
      const cards = root.findAll((el) => el.classList.contains('iw-card'));
      for (let i = 0; i < 4; i++) cards[i]!.click();

      const approxEl = root.findAll((el) => el.classList.contains('iw-approx-score'))[0]!;
      expect(approxEl.textContent).toBe('275');

      const hintPill = root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))[0]!;
      expect(hintPill).toBeDefined();
      const pillText = hintPill.textContent;
      expect(pillText).toContain('霜雷破');
      expect(pillText).toContain('法伤');
      expect(pillText).toMatch(/1\.3×伤|×1\.3/);
      expect(pillText).not.toContain('≈249');

      const castSub = root.findAll((el) => el.classList.contains('iw-cast-btn-sub'))[0]!;
      expect(castSub.textContent).toContain('法伤');
      expect(castSub.textContent).not.toContain('≈249');

      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.allText()).not.toMatch(
        /\b(ember|frost|thunder|shadow|two_pair|frost_thunder|ember_thunder|glaze|cinnabar|gold_wax|ink_seal|draw_order)\b/i,
      );
      expect(hintPill.innerHTML).toBe('');
      expect(castSub.innerHTML).toBe('');
      expect(hintPill.title).toContain('×1.35');

      // 场景 B：0 灯芯 Lv.1 烬两对 [烬10,烬10,烬8,烬8]（275 / 289, ×1.05）
      // vs 雷火劫融合两对 [烬10,烬10,雷5,雷5]（249 / 336, ×1.35, 法伤比 336/289 ≈ 1.16，覆盖 [1.15, 1.2) 舍入边界）
      const emberHand: readonly Card[] = [
        mk('p2_e10a', 'ember', 10),
        mk('p2_e10b', 'ember', 10),
        mk('p2_e8a', 'ember', 8),
        mk('p2_e8b', 'ember', 8),
        mk('p2_et5a', 'thunder', 5),
        mk('p2_et5b', 'thunder', 5),
      ];
      handUI.clearSelection();
      handUI.update({
        hand: emberHand,
        handLimit: 8,
        drawPileCount: 12,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
      });
      const emberCards = root.findAll((el) => el.classList.contains('iw-card'));
      for (let i = 0; i < 4; i++) emberCards[i]!.click();

      const emberPill = root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))[0]!;
      expect(emberPill).toBeDefined();
      expect(emberPill.textContent).toContain('雷火劫');
      expect(emberPill.textContent).toContain('法伤');
      expect(emberPill.textContent).toMatch(/1\.16×伤|×1\.16/);
      expect(emberPill.textContent).not.toContain('≈249');
      expect(ribbon.allText()).not.toMatch(
        /\b(ember|frost|thunder|shadow|two_pair|frost_thunder|ember_thunder|glaze|cinnabar|gold_wax|ink_seal|draw_order)\b/i,
      );
    } finally {
      handUI.destroy();
    }
  });

  it('[N1-FEEL-1] 0 灯芯首夜/通用手牌推荐：computeStarterReadyHandCue + 行者亲和元素平局择优 + sortMode 零自推荐 + HandUI 满手燃尽共存', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // (a) 0 灯芯 Night 1 寒江客：霜2, 霜6, 霜8, 霜9, 烬6, 雷9, 影4, 烬10 -> 推荐两对 (6+6, 9+9) 与「首夜推荐」
    const n1Hand: readonly Card[] = [
      mk('n1_f2', 'frost', 2),
      mk('n1_f6', 'frost', 6),
      mk('n1_f8', 'frost', 8),
      mk('n1_f9', 'frost', 9),
      mk('n1_e6', 'ember', 6),
      mk('n1_t9', 'thunder', 9),
      mk('n1_s4', 'shadow', 4),
      mk('n1_e10', 'ember', 10),
    ];
    // 保持 computeBuildReadyHandCue(hand, []) 严格返回 null 兼容既有契约
    expect(computeBuildReadyHandCue(n1Hand, [])).toBeNull();

    const n1Cue = computeStarterReadyHandCue(n1Hand, {
      walkerId: 'frost_wanderer',
      nightNumber: 1,
      effectiveMaxHandSize: 8,
    })!;
    expect(n1Cue).not.toBeNull();
    expect(n1Cue.buildBadge).toBe('首夜推荐');
    expect(n1Cue.handType).toBe('two_pair');
    expect(n1Cue.handName).toBe('两对');
    expect(n1Cue.fusionName).toBeNull();
    expect([...n1Cue.recommendedCardIds].sort()).toEqual(['n1_e6', 'n1_f6', 'n1_f9', 'n1_t9']);
    const n1ExpectedPreview = computeHandPreview(n1Hand, [1, 3, 4, 5], {
      walkerId: 'frost_wanderer',
      nightNumber: 1,
      effectiveMaxHandSize: 8,
    })!;
    expect(n1Cue.estimatedScore).toBe(n1ExpectedPreview.estimatedScore);
    expect(n1Cue.extraCasts).toBe(n1ExpectedPreview.extraCasts);
    expect(n1Cue.estimatedEffectiveScore).toBe(
      n1ExpectedPreview.estimatedScore * (1 + n1ExpectedPreview.extraCasts),
    );
    expect(n1Cue.estimatedScore).toBeGreaterThan(0);

    // 未传 previewCtx 时仍可按静态威能选出两对并默认「首夜推荐」
    const staticCue = computeStarterReadyHandCue(n1Hand)!;
    expect(staticCue.buildBadge).toBe('首夜推荐');
    expect(staticCue.handType).toBe('two_pair');
    expect(staticCue.fusionName).toBeNull();
    expect(staticCue.estimatedScore).toBeUndefined();

    // 同分同法伤平局：按行者亲和元素张数择优（frost_wanderer → frost, thunder_disciple → thunder, book_burner → ember, faceless_actor → shadow）
    // 3 张烬锁定主元素=烬(×1.05)，tie_t4 故意排在 tie_f4 之前验证 frost_wanderer 不会因入牌序误选雷4
    const tieFtHand: readonly Card[] = [
      mk('tie_e2', 'ember', 2),
      mk('tie_e3', 'ember', 3),
      mk('tie_t4', 'thunder', 4),
      mk('tie_f4', 'frost', 4),
      mk('tie_e5', 'ember', 5),
      mk('tie_s6', 'shadow', 6),
    ];
    const frostTie = computeStarterReadyHandCue(tieFtHand, {
      walkerId: 'frost_wanderer',
      nightNumber: 1,
    })!;
    const thunderTie = computeStarterReadyHandCue(tieFtHand, {
      walkerId: 'thunder_disciple',
      nightNumber: 1,
    })!;
    expect(frostTie.handType).toBe('straight');
    expect(frostTie.recommendedCardIds).toContain('tie_f4');
    expect(frostTie.recommendedCardIds).not.toContain('tie_t4');
    expect(thunderTie.handType).toBe('straight');
    expect(thunderTie.recommendedCardIds).toContain('tie_t4');
    expect(thunderTie.recommendedCardIds).not.toContain('tie_f4');

    // 3 张雷锁定主元素=雷(×1.0)，tie_e4 排在 tie_s4 之前验证 faceless_actor 择优 shadow、book_burner 择优 ember
    const tieEsHand: readonly Card[] = [
      mk('tie_t2', 'thunder', 2),
      mk('tie_t3', 'thunder', 3),
      mk('tie_e4', 'ember', 4),
      mk('tie_s4', 'shadow', 4),
      mk('tie_t5', 'thunder', 5),
      mk('tie_f6', 'frost', 6),
    ];
    const shadowTie = computeStarterReadyHandCue(tieEsHand, {
      walkerId: 'faceless_actor',
      nightNumber: 1,
    })!;
    const emberTie = computeStarterReadyHandCue(tieEsHand, {
      walkerId: 'book_burner',
      nightNumber: 1,
    })!;
    expect(shadowTie.recommendedCardIds).toContain('tie_s4');
    expect(shadowTie.recommendedCardIds).not.toContain('tie_e4');
    expect(emberTie.recommendedCardIds).toContain('tie_e4');
    expect(emberTie.recommendedCardIds).not.toContain('tie_s4');

    // >8 张扩手路径同样覆盖行者亲和元素平局择优
    const tieFtHand9: readonly Card[] = [
      ...tieFtHand,
      mk('tie_pad1', 'shadow', 8),
      mk('tie_pad2', 'frost', 9),
      mk('tie_pad3', 'thunder', 10),
    ];
    const frostTie9 = computeStarterReadyHandCue(tieFtHand9, {
      walkerId: 'frost_wanderer',
      nightNumber: 1,
      effectiveMaxHandSize: 9,
    })!;
    expect(frostTie9.handType).toBe('straight');
    expect(frostTie9.recommendedCardIds).toContain('tie_f4');

    // (b) 0 灯芯全异点、非顺子、非同素散牌（以及 <2 张手牌）返回 null
    const allScatter8: readonly Card[] = [
      mk('sc_e1', 'ember', 1),
      mk('sc_f2', 'frost', 2),
      mk('sc_t3', 'thunder', 3),
      mk('sc_s4', 'shadow', 4),
      mk('sc_e7', 'ember', 7),
      mk('sc_f8', 'frost', 8),
      mk('sc_t9', 'thunder', 9),
      mk('sc_s10', 'shadow', 10),
    ];
    expect(computeStarterReadyHandCue(allScatter8, { nightNumber: 1 })).toBeNull();
    expect(computeStarterReadyHandCue([mk('solo', 'frost', 9)], { nightNumber: 1 })).toBeNull();
    expect(computeStarterReadyHandCue([], { nightNumber: 1 })).toBeNull();

    // (c) nightNumber: 4 且 0 灯芯（如中途卖光灯芯）返回 buildBadge: '通用推荐'
    const n4Cue = computeStarterReadyHandCue(n1Hand, {
      walkerId: 'frost_wanderer',
      nightNumber: 4,
      effectiveMaxHandSize: 8,
    })!;
    expect(n4Cue.buildBadge).toBe('通用推荐');
    expect(n4Cue.handType).toBe('two_pair');
    expect(n4Cue.estimatedScore).toBe(n1Cue.estimatedScore);

    // (d) sortMode (draw_order / rank / element) 严格单源一致且零无限自推荐（含朱砂/琉璃结算序敏感 <=8 与 >8）
    const sealFlush5: readonly Card[] = [
      mk('sf_f2c', 'frost', 2, 'cinnabar'),
      mk('sf_f4', 'frost', 4),
      mk('sf_f6', 'frost', 6),
      mk('sf_f8', 'frost', 8),
      mk('sf_f10g', 'frost', 10, 'glaze'),
    ];
    const sealFlush9: readonly Card[] = [
      ...sealFlush5,
      mk('sf_f3', 'frost', 3),
      mk('sf_e5', 'ember', 5),
      mk('sf_t7', 'thunder', 7),
      mk('sf_s9', 'shadow', 9),
    ];
    const drawSealCue = computeStarterReadyHandCue(sealFlush5, {
      nightNumber: 1,
      sortMode: 'draw_order',
    })!;
    expect(drawSealCue.sealHighlightLabel).toBe('含琉璃·朱砂');
    for (const mode of ['draw_order', 'rank', 'element'] as const) {
      const cue5 = computeStarterReadyHandCue(sealFlush5, {
        nightNumber: 1,
        sortMode: mode,
      })!;
      const indices5 = cue5.recommendedCardIds.map((id) =>
        sealFlush5.findIndex((c) => c.id === id),
      );
      const preview5 = computeHandPreview(sealFlush5, indices5, {
        nightNumber: 1,
        sortMode: mode,
      })!;
      expect(cue5.estimatedScore).toBe(preview5.estimatedScore);
      expect(preview5.betterHandHint).toBeNull();

      const cue9 = computeStarterReadyHandCue(sealFlush9, {
        nightNumber: 1,
        effectiveMaxHandSize: 9,
        sortMode: mode,
      })!;
      const indices9 = cue9.recommendedCardIds.map((id) =>
        sealFlush9.findIndex((c) => c.id === id),
      );
      const preview9 = computeHandPreview(sealFlush9, indices9, {
        nightNumber: 1,
        effectiveMaxHandSize: 9,
        sortMode: mode,
      })!;
      expect(cue9.estimatedScore).toBe(preview9.estimatedScore);
      expect(preview9.betterHandHint).toBeNull();

      const n1SortedCue = computeStarterReadyHandCue(n1Hand, {
        walkerId: 'frost_wanderer',
        nightNumber: 1,
        sortMode: mode,
      })!;
      expect([...n1SortedCue.recommendedCardIds].sort()).toEqual([
        'n1_e6',
        'n1_f6',
        'n1_f9',
        'n1_t9',
      ]);
      expect(n1SortedCue.estimatedScore).toBe(n1Cue.estimatedScore);
    }

    // (e) HandUI DOM：8/8 满手 0 灯芯首夜同时渲染「首夜推荐」、契标(.is-build-rec)、一键「选中「两对」」、紧凑「· 满手将燃」与最旧牌「即将燃尽」
    const { doc, root } = createR2Dom();
    let castCount = 0;
    const handUI = new HandUI({
      bindGlobalContextMenu: false,
      onCast: () => {
        castCount += 1;
      },
    });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: n1Hand,
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 1,
      });

      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(false);
      expect(ribbon.classList.contains('is-empty')).toBe(false);
      expect(ribbon.allText()).toContain('首夜推荐');
      expect(ribbon.allText()).toContain(
        `手牌已齐【两对】 ≈ ${n1Cue.estimatedScore!.toLocaleString('en-US')} · 点选带「契」标符牌施放 · 满手将燃`,
      );

      const selectBtn = root.findAll((el) =>
        el.classList.contains('iw-build-ready-select-btn'),
      )[0]!;
      expect(selectBtn).toBeDefined();
      expect(selectBtn.textContent).toBe('选中「两对」');

      const recCards = root.findAll((el) => el.classList.contains('is-build-rec'));
      expect(recCards.map((el) => el.dataset.cardId).sort()).toEqual([
        'n1_e6',
        'n1_f6',
        'n1_f9',
        'n1_t9',
      ]);
      const pips = root.findAll((el) => el.classList.contains('iw-card-build-pip'));
      expect(pips).toHaveLength(4);
      expect(pips.every((el) => el.textContent === '契')).toBe(true);

      // 最旧牌（n1_f2）保留「即将燃尽」标签与 .is-burning-soon
      const allCards = root.findAll((el) => el.classList.contains('iw-card'));
      expect(allCards[0]!.dataset.cardId).toBe('n1_f2');
      expect(allCards[0]!.classList.contains('is-burning-soon')).toBe(true);
      expect(allCards[0]!.allText()).toContain('即将燃尽');

      // 最旧牌带墨封时，紧凑提示切为「· 满手墨爆」且保留成牌推荐
      handUI.update({
        hand: [{ ...n1Hand[0]!, seal: 'ink_seal' }, ...n1Hand.slice(1)],
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 1,
      });
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.allText()).toContain('· 满手墨爆');

      // 非满手（7/8）时不附带「满手将燃」后缀；nightNumber: 4 切为「通用推荐」
      handUI.update({
        hand: n1Hand.slice(0, 7),
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.4,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 4,
      });
      expect(ribbon.allText()).toContain('通用推荐');
      expect(ribbon.allText()).not.toContain('满手将燃');

      // 抽弃堆均空（不可溢出燃尽）的 8/8 手牌同样不附带「满手将燃」
      handUI.update({
        hand: n1Hand,
        handLimit: 8,
        drawPileCount: 0,
        discardPileCount: 0,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 1,
      });
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.allText()).not.toContain('满手将燃');

      // 恢复 8/8 可燃尽态并点击「选中「两对」」：仅选牌不施放、实算分严格一致、零自推荐
      handUI.update({
        hand: n1Hand,
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 1,
      });
      root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]!.click();
      expect(castCount).toBe(0);
      expect(
        handUI
          .getSelectedHandIndices()
          .map((idx) => n1Hand[idx]!.id)
          .sort(),
      ).toEqual(['n1_e6', 'n1_f6', 'n1_f9', 'n1_t9']);
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
      expect(root.findAll((el) => el.classList.contains('iw-approx-score'))[0]!.textContent).toBe(
        String(n1Cue.estimatedScore),
      );
      expect(root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))).toHaveLength(0);

      // 切回空选 + setSortMode('rank') 对朱砂/琉璃手牌立即刷新预估分且零自推荐
      handUI.clearSelection();
      handUI.update({
        hand: sealFlush5,
        handLimit: 8,
        drawPileCount: 16,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [],
        nightNumber: 1,
      });
      const rankSealCue = computeStarterReadyHandCue(sealFlush5, {
        nightNumber: 1,
        sortMode: 'rank',
      })!;
      handUI.setSortMode('rank');
      expect(ribbon.allText()).toContain(
        `≈ ${rankSealCue.estimatedScore!.toLocaleString('en-US')}`,
      );
      root.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]!.click();
      expect(root.findAll((el) => el.classList.contains('iw-approx-score'))[0]!.textContent).toBe(
        String(rankSealCue.estimatedScore),
      );
      expect(root.findAll((el) => el.classList.contains('iw-preview-hint-pill'))).toHaveLength(0);

      // 严格让位第一夜教学指引（即使 0 灯芯已有两对）
      const tut = computeNight1TutorialGuidance(n1Hand, {
        pairCast: false,
        straightCast: false,
      });
      handUI.update({
        hand: n1Hand,
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 1,
        tutorialGuidance: tut,
      });
      expect(ribbon.classList.contains('is-tutorial-coach')).toBe(true);
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
      expect(root.findAll((el) => el.classList.contains('is-build-rec'))).toHaveLength(0);
      expect(root.findAll((el) => el.classList.contains('iw-card-build-pip'))).toHaveLength(0);

      // 安全与样式红线：零动态 innerHTML、零英文枚举泄漏
      handUI.clearSelection();
      handUI.update({
        hand: n1Hand,
        handLimit: 8,
        drawPileCount: 24,
        discardPileCount: 0,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        walkerId: 'frost_wanderer',
        nightNumber: 1,
      });
      expect(ribbon.findAll(() => true).every((el) => el.innerHTML === '')).toBe(true);
      expect(ribbon.allText()).not.toMatch(
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|frost_wanderer|draw_order)\b/i,
      );
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
    } finally {
      handUI.destroy();
    }
  });

  it('[BUILD-UX-2] 非融合两对构筑（余烬/朱砂炉/2烬/双响）单对+单牌听牌引导、死听过滤、绑定元素优先与防拆听零乒乓', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const enumLeakPattern =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|ink_seal|glaze|cinnabar|gold_wax)\b/i;

    // 1. 余烬（单芯非融合 two_pair）持 1 对 [烬8, 霜8] + 单牌 [烬10, 霜3, 雷5, 影2]，牌库余 10 点 -> 精确留 [烬8, 霜8, 烬10] 并甩杂牌过牌
    const remnantWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
    ];
    const emberNearHand: readonly Card[] = [
      mk('tp_e8', 'ember', 8),
      mk('tp_f8', 'frost', 8),
      mk('tp_e10', 'ember', 10),
      mk('tp_f3', 'frost', 3),
      mk('tp_t5', 'thunder', 5),
      mk('tp_s2', 'shadow', 2),
    ];
    const emberNearDeck: readonly Card[] = [
      ...emberNearHand,
      mk('tp_dk_f10', 'frost', 10),
      mk('tp_dk_t10', 'thunder', 10),
      mk('tp_dk_s3', 'shadow', 3),
      mk('tp_dk_f5', 'frost', 5),
    ];
    const remnantCue = computeBuildNearReadyCue(
      emberNearHand,
      remnantWicks,
      WICKS_BY_ID,
      SECTS,
      emberNearDeck,
    )!;
    expect(remnantCue).not.toBeNull();
    expect(remnantCue.buildBadge).toBe('烬门倾向·推两对');
    expect(remnantCue.targetHandName).toBe('两对');
    expect(remnantCue.missingSummary).toBe('差 1 张「10点」凑【两对】');
    expect(remnantCue.holdCardIds).toEqual(['tp_e8', 'tp_f8', 'tp_e10']);
    expect(remnantCue.cycleHint).toBe('留「留」标牌，甩杂牌过牌');
    expect(remnantCue.deckOutCount).toBe(2);
    expect(remnantCue.cycleCardIds.length).toBeGreaterThan(0);
    expect(remnantCue.cycleCardIds).toEqual(['tp_s2', 'tp_f3', 'tp_t5']);
    expect(remnantCue.cycleCardIds.some((id) => remnantCue.holdCardIds.includes(id))).toBe(false);
    expect(
      `${remnantCue.buildBadge} ${remnantCue.targetHandName} ${remnantCue.missingSummary} ${remnantCue.cycleHint}`,
    ).not.toMatch(enumLeakPattern);

    // 朱砂炉单芯 & 双响单芯（无元素绑定）同样覆盖单对听两对
    const furnaceCue = computeBuildNearReadyCue(
      emberNearHand,
      [{ id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 }],
      WICKS_BY_ID,
      SECTS,
      emberNearDeck,
    )!;
    expect(furnaceCue).not.toBeNull();
    expect(furnaceCue.targetHandName).toBe('两对');
    expect(furnaceCue.holdCardIds).toEqual(['tp_e8', 'tp_f8', 'tp_e10']);

    const doubleEchoHand: readonly Card[] = [
      mk('de_f8', 'frost', 8),
      mk('de_t8', 'thunder', 8),
      mk('de_s9', 'shadow', 9),
      mk('de_f2', 'frost', 2),
      mk('de_t4', 'thunder', 4),
    ];
    const doubleEchoCue = computeBuildNearReadyCue(
      doubleEchoHand,
      [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
      WICKS_BY_ID,
      SECTS,
      [...doubleEchoHand, mk('de_dk_f9', 'frost', 9)],
    )!;
    expect(doubleEchoCue).not.toBeNull();
    expect(doubleEchoCue.targetHandName).toBe('两对');
    expect(doubleEchoCue.missingSummary).toBe('差 1 张「9点」凑【两对】');
    expect(doubleEchoCue.holdCardIds).toEqual(['de_f8', 'de_t8', 'de_s9']);
    expect(doubleEchoCue.deckOutCount).toBe(1);
    expect(doubleEchoCue.cycleCardIds).toEqual(['de_f2', 'de_t4']);

    // 短手牌守卫（≤4 张手牌仅剩 1 张可甩杂牌，单甩 0.3× 不如直接打对子）-> 返回 null
    const short4Hand: readonly Card[] = [
      mk('sh_e8', 'ember', 8),
      mk('sh_f8', 'frost', 8),
      mk('sh_e10', 'ember', 10),
      mk('sh_t4', 'thunder', 4),
    ];
    expect(
      computeBuildNearReadyCue(
        short4Hand,
        remnantWicks,
        WICKS_BY_ID,
        SECTS,
        [...short4Hand, mk('sh_dk_f10', 'frost', 10)],
      ),
    ).toBeNull();

    // 蜡封计分牌（朱砂）优先留核，墨封伴弃牌不被误留核而顺利进入过牌队列
    const sealVsInkHand: readonly Card[] = [
      mk('sv_e8', 'ember', 8),
      mk('sv_f8', 'frost', 8),
      mk('sv_f4_cin', 'frost', 4, 'cinnabar'),
      mk('sv_s9_ink', 'shadow', 9, 'ink_seal'),
      mk('sv_t10', 'thunder', 10),
    ];
    const sealVsInkDeck: readonly Card[] = [
      ...sealVsInkHand,
      mk('sv_dk_t4', 'thunder', 4),
      mk('sv_dk_f9', 'frost', 9),
      mk('sv_dk_s10', 'shadow', 10),
    ];
    const sealVsInkCue = computeBuildNearReadyCue(
      sealVsInkHand,
      remnantWicks,
      WICKS_BY_ID,
      SECTS,
      sealVsInkDeck,
    )!;
    expect(sealVsInkCue).not.toBeNull();
    expect(sealVsInkCue.holdCardIds).toEqual(['sv_e8', 'sv_f8', 'sv_f4_cin']);
    expect(sealVsInkCue.cycleCardIds).toContain('sv_s9_ink');

    // 2. 死听过滤：牌库中不存在任何单牌点数的余张 -> 返回 null
    const deadDeck: readonly Card[] = [
      ...emberNearHand,
      mk('tp_dk_e1', 'ember', 1),
      mk('tp_dk_f4', 'frost', 4),
      mk('tp_dk_t7', 'thunder', 7),
      mk('tp_dk_s9', 'shadow', 9),
    ];
    expect(
      computeBuildNearReadyCue(emberNearHand, remnantWicks, WICKS_BY_ID, SECTS, deadDeck),
    ).toBeNull();

    // 3. 绑定元素约束（2烬共鸣）：
    const twoEmberWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
    ];
    // 3a. 现有对子无烬牌 [霜8, 雷8] + 单牌含烬4与霜10 -> 优先留烬4（任意4点即可成含烬两对）
    const noEmberPairWithEmberKickerHand: readonly Card[] = [
      mk('be_f8', 'frost', 8),
      mk('be_t8', 'thunder', 8),
      mk('be_e4', 'ember', 4),
      mk('be_f10', 'frost', 10),
      mk('be_s2', 'shadow', 2),
    ];
    const noEmberPairWithEmberKickerDeck: readonly Card[] = [
      ...noEmberPairWithEmberKickerHand,
      mk('be_dk_f4', 'frost', 4),
      mk('be_dk_s4', 'shadow', 4),
      mk('be_dk_e10', 'ember', 10),
    ];
    const emberKickerCue = computeBuildNearReadyCue(
      noEmberPairWithEmberKickerHand,
      twoEmberWicks,
      WICKS_BY_ID,
      SECTS,
      noEmberPairWithEmberKickerDeck,
    )!;
    expect(emberKickerCue).not.toBeNull();
    expect(emberKickerCue.targetHandName).toBe('两对');
    expect(emberKickerCue.holdCardIds).toEqual(['be_f8', 'be_t8', 'be_e4']);
    expect(emberKickerCue.missingSummary).toBe('差 1 张「4点」凑【两对】');
    expect(emberKickerCue.deckOutCount).toBe(2);

    // 3b. 现有对子与全部单牌均无烬牌 [霜8, 雷8] + [霜10, 影6, 雷2] -> 仅统计烬牌余张并明示「差 1 张「烬X」凑【两对】」；
    //     若 10 点牌库仅剩非烬牌（0 烬死听）而 6 点牌库有烬6，则自动跳过死听 10 点改听「烬6」！
    const zeroEmberHand: readonly Card[] = [
      mk('ze_f8', 'frost', 8),
      mk('ze_t8', 'thunder', 8),
      mk('ze_f10', 'frost', 10),
      mk('ze_s6', 'shadow', 6),
      mk('ze_t2', 'thunder', 2),
    ];
    const onlyEmber6Deck: readonly Card[] = [
      ...zeroEmberHand,
      mk('ze_dk_t10', 'thunder', 10), // 非烬10 -> 不满足2烬绑定元素，跳过
      mk('ze_dk_s10', 'shadow', 10),
      mk('ze_dk_e6', 'ember', 6), // 唯一合法烬牌听口
      mk('ze_dk_f6', 'frost', 6), // 不计入 deckOutCount
    ];
    const boundOutCue = computeBuildNearReadyCue(
      zeroEmberHand,
      twoEmberWicks,
      WICKS_BY_ID,
      SECTS,
      onlyEmber6Deck,
    )!;
    expect(boundOutCue).not.toBeNull();
    expect(boundOutCue.targetHandName).toBe('两对');
    expect(boundOutCue.holdCardIds).toEqual(['ze_f8', 'ze_t8', 'ze_s6']);
    expect(boundOutCue.missingSummary).toBe('差 1 张「烬6」凑【两对】');
    expect(boundOutCue.deckOutCount).toBe(1);

    // 牌库中完全无任何单牌对应烬牌 -> 绑定元素死听过滤返回 null
    const zeroEmberDeadDeck: readonly Card[] = [
      ...zeroEmberHand,
      mk('ze_dk_t10_dead', 'thunder', 10),
      mk('ze_dk_f6_dead', 'frost', 6),
      mk('ze_dk_s2_dead', 'shadow', 2),
    ];
    expect(
      computeBuildNearReadyCue(zeroEmberHand, twoEmberWicks, WICKS_BY_ID, SECTS, zeroEmberDeadDeck),
    ).toBeNull();

    // 4. 守卫校验：
    // 4a. 已有 2 组对子（含两对已齐与无烬双对）均不触发听两对
    const twoPairsReadyHand: readonly Card[] = [
      mk('r2_e8', 'ember', 8),
      mk('r2_f8', 'frost', 8),
      mk('r2_f4', 'frost', 4),
      mk('r2_t4', 'thunder', 4),
      mk('r2_s9', 'shadow', 9),
    ];
    expect(
      computeBuildNearReadyCue(
        twoPairsReadyHand,
        remnantWicks,
        WICKS_BY_ID,
        SECTS,
        [...twoPairsReadyHand, mk('r2_dk_e9', 'ember', 9)],
      ),
    ).toBeNull();

    const twoNonEmberPairsHand: readonly Card[] = [
      mk('ne2_f8', 'frost', 8),
      mk('ne2_t8', 'thunder', 8),
      mk('ne2_f4', 'frost', 4),
      mk('ne2_s4', 'shadow', 4),
      mk('ne2_e9', 'ember', 9),
    ];
    expect(
      computeBuildNearReadyCue(
        twoNonEmberPairsHand,
        twoEmberWicks,
        WICKS_BY_ID,
        SECTS,
        [...twoNonEmberPairsHand, mk('ne2_dk_f9', 'frost', 9)],
      ),
    ).toBeNull();

    // 4b. 已有三条不拆三条去听两对
    const existingTripleHand: readonly Card[] = [
      mk('tr_e7', 'ember', 7),
      mk('tr_f7', 'frost', 7),
      mk('tr_t7', 'thunder', 7),
      mk('tr_e10', 'ember', 10),
      mk('tr_s2', 'shadow', 2),
    ];
    expect(
      computeBuildNearReadyCue(
        existingTripleHand,
        remnantWicks,
        WICKS_BY_ID,
        SECTS,
        [...existingTripleHand, mk('tr_dk_f10', 'frost', 10)],
      ),
    ).toBeNull();

    // 4c. 融合构筑（并蒂·冰火盏）严格走 Section 4 融合分支，不可落入非融合两对分支
    const dualWicks: readonly WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ];
    const dualValidHand: readonly Card[] = [
      mk('df_e5', 'ember', 5),
      mk('df_f5', 'frost', 5),
      mk('df_f8', 'frost', 8),
      mk('df_s2', 'shadow', 2),
    ];
    const dualCue = computeBuildNearReadyCue(
      dualValidHand,
      dualWicks,
      WICKS_BY_ID,
      SECTS,
      [...dualValidHand, mk('df_dk_e8', 'ember', 8), mk('df_dk_t2', 'thunder', 2)],
    )!;
    expect(dualCue).not.toBeNull();
    expect(dualCue.targetHandName).toBe('两对·蒸汽爆');
    const dualImpossibleHand: readonly Card[] = [
      mk('di_e5', 'ember', 5),
      mk('di_t5', 'thunder', 5),
      mk('di_f8', 'frost', 8),
      mk('di_s2', 'shadow', 2),
    ];
    expect(
      computeBuildNearReadyCue(
        dualImpossibleHand,
        dualWicks,
        WICKS_BY_ID,
        SECTS,
        [...dualImpossibleHand, mk('di_dk_f8', 'frost', 8), mk('di_dk_e2', 'ember', 2)],
      ),
    ).toBeNull();

    // 4d. 混合构筑高阶目标优先（2烬 + 2霜 持 4 霜含对子 -> 同元素优先于两对）
    const emberFrostWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ];
    const fourFrostWithPairHand: readonly Card[] = [
      mk('ef_f8a', 'frost', 8),
      mk('ef_f8b', 'frost', 8),
      mk('ef_f3', 'frost', 3),
      mk('ef_f9', 'frost', 9),
      mk('ef_e10', 'ember', 10),
      mk('ef_s2', 'shadow', 2),
    ];
    const emberFrostCue = computeBuildNearReadyCue(
      fourFrostWithPairHand,
      emberFrostWicks,
      WICKS_BY_ID,
      SECTS,
      [...fourFrostWithPairHand, mk('ef_dk_f1', 'frost', 1), mk('ef_dk_t10', 'thunder', 10)],
    )!;
    expect(emberFrostCue).not.toBeNull();
    expect(emberFrostCue.targetHandName).toBe('同元素');

    // 5. computeHandPreview 拆听联动与零乒乓闭环：
    // 5a. 选核心踢脚牌 [烬10] 或对子半边 [烬8] -> breaksNearReadyDraw === '两对' 且 betterHandHint === null
    const breakKickerPreview = computeHandPreview(emberNearHand, [2], {
      wicks: remnantWicks,
      deckCards: emberNearDeck,
    })!;
    expect(breakKickerPreview.breaksNearReadyDraw).toBe('两对');
    expect(breakKickerPreview.betterHandHint).toBeNull();
    expect(breakKickerPreview.nearReadyHoldCardIds).toEqual(['tp_e8', 'tp_f8', 'tp_e10']);
    expect(breakKickerPreview.nearReadyCycleCardIds).toEqual(['tp_s2', 'tp_f3', 'tp_t5']);
    expect(breakKickerPreview.nearReadyDeckOutCount).toBe(2);

    const breakPairHalfPreview = computeHandPreview(emberNearHand, [0], {
      wicks: remnantWicks,
      deckCards: emberNearDeck,
    })!;
    expect(breakPairHalfPreview.breaksNearReadyDraw).toBe('两对');
    expect(breakPairHalfPreview.betterHandHint).toBeNull();

    // 5b. 选非构筑对子 [烬8, 霜8] -> 同样报 breaksNearReadyDraw === '两对' 且不反向推荐自循环
    const breakPairPreview = computeHandPreview(emberNearHand, [0, 1], {
      wicks: remnantWicks,
      deckCards: emberNearDeck,
    })!;
    expect(breakPairPreview.handType).toBe('pair');
    expect(breakPairPreview.breaksNearReadyDraw).toBe('两对');
    expect(breakPairPreview.betterHandHint).toBeNull();
    expect(breakPairPreview.nearReadyCycleCardIds).toEqual(['tp_s2', 'tp_f3', 'tp_t5']);

    // 5c. 选中推荐保核过牌 [影2, 霜3, 雷5] -> breaksNearReadyDraw === null 且 betterHandHint === null（零乒乓！）
    const cycleIdxs = remnantCue.cycleCardIds.map((id) =>
      emberNearHand.findIndex((c) => c.id === id),
    );
    const safeCyclePreview = computeHandPreview(emberNearHand, cycleIdxs, {
      wicks: remnantWicks,
      deckCards: emberNearDeck,
    })!;
    expect(safeCyclePreview.breaksNearReadyDraw).toBeNull();
    expect(safeCyclePreview.betterHandHint).toBeNull();
    expect(safeCyclePreview.nearReadyHoldCardIds).toEqual(['tp_e8', 'tp_f8', 'tp_e10']);
    expect(safeCyclePreview.nearReadyDeckOutCount).toBe(2);
  });

  it('[BUILD-UX-3] 战中非满手超集升级提示：四条→五条与同元素→同顺的活张精准计数、满手/死听抑制与 HandUI DOM/缓存联动', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const shadowWicks: readonly WickState[] = [
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
    ];
    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ];

    // 1. 四条（6/8 手牌持 4 张 2 点）+ 牌库余 3 张 2 点 -> 提示「库余 3 张可升【五条】」
    const quadHand6: readonly Card[] = [
      mk('q_e2', 'ember', 2),
      mk('q_f2', 'frost', 2),
      mk('q_t2', 'thunder', 2),
      mk('q_s2', 'shadow', 2),
      mk('q_e7', 'ember', 7),
      mk('q_f9', 'frost', 9),
    ];
    const quadDeck3Outs: readonly Card[] = [
      ...quadHand6,
      mk('q_dk_e2b', 'ember', 2),
      mk('q_dk_f2b', 'frost', 2),
      mk('q_dk_s2b', 'shadow', 2),
      mk('q_dk_t5', 'thunder', 5),
      mk('q_dk_s10', 'shadow', 10),
    ];
    const quadCue = computeBuildReadyHandCue(quadHand6, shadowWicks, WICKS_BY_ID, SECTS, {
      deckCards: quadDeck3Outs,
      maxHandSize: 8,
    })!;
    expect(quadCue).not.toBeNull();
    expect(quadCue.handType).toBe('four_of_a_kind');
    expect(quadCue.supersetUpgradeTarget).toBe('five_of_a_kind');
    expect(quadCue.supersetUpgradeOutCount).toBe(3);
    expect(quadCue.supersetUpgradeHint).toBe('库余 3 张可升【五条】');

    // 0 灯芯通用推荐同样支持四条→五条超集提示
    const starterQuadCue = computeStarterReadyHandCue(quadHand6, {
      deckCards: quadDeck3Outs,
      maxHandSize: 8,
      nightNumber: 1,
    })!;
    expect(starterQuadCue.handType).toBe('four_of_a_kind');
    expect(starterQuadCue.supersetUpgradeTarget).toBe('five_of_a_kind');
    expect(starterQuadCue.supersetUpgradeOutCount).toBe(3);
    expect(starterQuadCue.supersetUpgradeHint).toBe('库余 3 张可升【五条】');

    // 2. 严守安全红线：满手（8/8 或 effectiveMaxHandSize === 6）、死听（0 活张）、未传 deckCards 均严格抑制
    const quadHand8: readonly Card[] = [
      ...quadHand6,
      mk('q_t4', 'thunder', 4),
      mk('q_s6', 'shadow', 6),
    ];
    const quadFullHandCue = computeBuildReadyHandCue(quadHand8, shadowWicks, WICKS_BY_ID, SECTS, {
      deckCards: [...quadDeck3Outs, mk('q_t4', 'thunder', 4), mk('q_s6', 'shadow', 6)],
      maxHandSize: 8,
    })!;
    expect(quadFullHandCue.handType).toBe('four_of_a_kind');
    expect(quadFullHandCue.supersetUpgradeTarget).toBeUndefined();
    expect(quadFullHandCue.supersetUpgradeOutCount).toBeUndefined();
    expect(quadFullHandCue.supersetUpgradeHint).toBeUndefined();

    const quadFull6LimitCue = computeBuildReadyHandCue(quadHand6, shadowWicks, WICKS_BY_ID, SECTS, {
      deckCards: quadDeck3Outs,
      effectiveMaxHandSize: 6,
    })!;
    expect(quadFull6LimitCue.supersetUpgradeHint).toBeUndefined();

    const quadDeadDeck: readonly Card[] = [
      ...quadHand6,
      mk('q_dk_e5', 'ember', 5),
      mk('q_dk_f8', 'frost', 8),
      mk('q_dk_t10', 'thunder', 10),
    ];
    const quadDeadCue = computeBuildReadyHandCue(quadHand6, shadowWicks, WICKS_BY_ID, SECTS, {
      deckCards: quadDeadDeck,
      maxHandSize: 8,
    })!;
    expect(quadDeadCue.handType).toBe('four_of_a_kind');
    expect(quadDeadCue.supersetUpgradeTarget).toBeUndefined();
    expect(quadDeadCue.supersetUpgradeOutCount).toBeUndefined();
    expect(quadDeadCue.supersetUpgradeHint).toBeUndefined();

    const quadNoDeckCue = computeBuildReadyHandCue(quadHand6, shadowWicks, WICKS_BY_ID, SECTS)!;
    expect(quadNoDeckCue.supersetUpgradeHint).toBeUndefined();

    // 3. 同元素（6/8 手牌持 5 张霜牌 5,6,7,8 + 2）+ 牌库含 霜4 与 霜9（另混入非霜 烬4 绝不误计）-> 「库余 2 张可升【同顺】」
    const flushHand6: readonly Card[] = [
      mk('fl_f5', 'frost', 5),
      mk('fl_f6', 'frost', 6),
      mk('fl_f7', 'frost', 7),
      mk('fl_f8', 'frost', 8),
      mk('fl_f2', 'frost', 2),
      mk('fl_e10', 'ember', 10),
    ];
    const flushDeck2Outs: readonly Card[] = [
      ...flushHand6,
      mk('fl_dk_f4', 'frost', 4),
      mk('fl_dk_f9', 'frost', 9),
      mk('fl_dk_e4', 'ember', 4), // 异色 4 不可计入同顺活张
      mk('fl_dk_t9', 'thunder', 9), // 异色 9 不可计入同顺活张
      mk('fl_dk_f1', 'frost', 1), // 霜 1 不补 5-6-7-8 同顺
    ];
    const flushCue = computeBuildReadyHandCue(flushHand6, frostWicks, WICKS_BY_ID, SECTS, {
      deckCards: flushDeck2Outs,
      maxHandSize: 8,
    })!;
    expect(flushCue).not.toBeNull();
    expect(flushCue.handType).toBe('flush');
    expect(flushCue.supersetUpgradeTarget).toBe('straight_flush');
    expect(flushCue.supersetUpgradeOutCount).toBe(2);
    expect(flushCue.supersetUpgradeHint).toBe('库余 2 张可升【同顺】');

    // 同元素满手 8/8 与 0 活张均严格抑制
    const flushHand8: readonly Card[] = [
      ...flushHand6,
      mk('fl_t3', 'thunder', 3),
      mk('fl_s1', 'shadow', 1),
    ];
    expect(
      computeBuildReadyHandCue(flushHand8, frostWicks, WICKS_BY_ID, SECTS, {
        deckCards: [...flushDeck2Outs, mk('fl_t3', 'thunder', 3), mk('fl_s1', 'shadow', 1)],
        maxHandSize: 8,
      })!.supersetUpgradeHint,
    ).toBeUndefined();

    const flushDeadDeck: readonly Card[] = [
      ...flushHand6,
      mk('fl_dk_e4_only', 'ember', 4),
      mk('fl_dk_t9_only', 'thunder', 9),
      mk('fl_dk_f1_only', 'frost', 1),
      mk('fl_dk_f10_only', 'frost', 10),
    ];
    expect(
      computeBuildReadyHandCue(flushHand6, frostWicks, WICKS_BY_ID, SECTS, {
        deckCards: flushDeadDeck,
        maxHandSize: 8,
      })!.supersetUpgradeHint,
    ).toBeUndefined();

    // 3b. 卡张同顺（4,6,7,8 + 2 缺 霜5）+ 规则改写灯芯（断桥雪+步雷诀 4 张成同顺）+ 已有完整同顺降档选同素时不误报
    const gutshotFlushHand: readonly Card[] = [
      mk('gs_f4', 'frost', 4),
      mk('gs_f6', 'frost', 6),
      mk('gs_f7', 'frost', 7),
      mk('gs_f8', 'frost', 8),
      mk('gs_f2', 'frost', 2),
      mk('gs_s10', 'shadow', 10),
    ];
    const gutshotCue = computeBuildReadyHandCue(gutshotFlushHand, frostWicks, WICKS_BY_ID, SECTS, {
      deckCards: [...gutshotFlushHand, mk('gs_dk_f5', 'frost', 5), mk('gs_dk_e5', 'ember', 5)],
      maxHandSize: 8,
    })!;
    expect(gutshotCue.supersetUpgradeTarget).toBe('straight_flush');
    expect(gutshotCue.supersetUpgradeOutCount).toBe(1);
    expect(gutshotCue.supersetUpgradeHint).toBe('库余 1 张可升【同顺】');

    const ruleModWicks: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
    ];
    const fourCardFlushHand: readonly Card[] = [
      mk('rm_f5', 'frost', 5),
      mk('rm_f6', 'frost', 6),
      mk('rm_f7', 'frost', 7),
      mk('rm_f2', 'frost', 2),
      mk('rm_e10', 'ember', 10),
    ];
    const ruleModCue = computeBuildReadyHandCue(fourCardFlushHand, ruleModWicks, WICKS_BY_ID, SECTS, {
      deckCards: [
        ...fourCardFlushHand,
        mk('rm_dk_f4', 'frost', 4),
        mk('rm_dk_f8', 'frost', 8),
        mk('rm_dk_e4', 'ember', 4),
      ],
      maxHandSize: 8,
    })!;
    expect(ruleModCue.handType).toBe('flush');
    expect(ruleModCue.supersetUpgradeTarget).toBe('straight_flush');
    expect(ruleModCue.supersetUpgradeOutCount).toBe(2);
    expect(ruleModCue.supersetUpgradeHint).toBe('库余 2 张可升【同顺】');

    // 手牌已直接含完整 5 张霜同顺（4..8），即使诀谱倒挂使 flush 分高于 straight_flush，也绝不提示再等摸同顺
    const alreadySfHand: readonly Card[] = [
      mk('asf_f4', 'frost', 4),
      mk('asf_f5', 'frost', 5),
      mk('asf_f6', 'frost', 6),
      mk('asf_f7', 'frost', 7),
      mk('asf_f8', 'frost', 8),
      mk('asf_f10', 'frost', 10),
    ];
    const alreadySfCue = computeBuildReadyHandCue(alreadySfHand, frostWicks, WICKS_BY_ID, SECTS, {
      deckCards: [...alreadySfHand, mk('asf_dk_f9', 'frost', 9), mk('asf_dk_f3', 'frost', 3)],
      maxHandSize: 8,
      manualLevels: { flush: 12, straight_flush: 1 },
    })!;
    expect(alreadySfCue.supersetUpgradeHint).toBeUndefined();

    // 4. HandUI DOM 闭环渲染、非阻塞选中、deckCards 活张耗尽缓存刷新与样式红线
    const { doc, root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const pushState = (
        hand: readonly Card[],
        wicks: readonly WickState[],
        deckCards: readonly Card[],
        handLimit = 8,
      ) => {
        handUI.update({
          hand,
          handLimit,
          drawPileCount: Math.max(0, deckCards.length - hand.length),
          discardPileCount: 0,
          drawProgress: 0.4,
          castCooldownRemaining: 0,
          wicks,
          deckCards,
          nightNumber: 3,
        });
      };

      // 4a. 四条 + 3 活张 -> 与「选中「四条」」并列显示 .iw-superset-upgrade-pill
      pushState(quadHand6, shadowWicks, quadDeck3Outs);
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      let pill = ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))[0]!;
      expect(pill).toBeDefined();
      expect(pill.textContent).toBe('库余 3 张可升【五条】');
      expect(pill.title).toContain('五条');
      expect(pill.title).toContain('四条');
      const quadSelectBtn = ribbon.findAll((el) =>
        el.classList.contains('iw-build-ready-select-btn'),
      )[0]!;
      expect(quadSelectBtn.textContent).toBe('选中「四条」');

      // 4b. deckCards 减少至 1 活张 -> 实时刷新文案；耗尽最后 1 活张 -> 立即移除胶囊且保留选中按钮
      const quadDeck1Out = quadDeck3Outs.filter(
        (c) => c.id !== 'q_dk_e2b' && c.id !== 'q_dk_f2b',
      );
      pushState(quadHand6, shadowWicks, quadDeck1Out);
      pill = ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))[0]!;
      expect(pill.textContent).toBe('库余 1 张可升【五条】');

      pushState(quadHand6, shadowWicks, quadDeadDeck);
      expect(ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))).toHaveLength(
        0,
      );
      expect(
        ribbon.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]?.textContent,
      ).toBe('选中「四条」');

      // 4c. 同元素 + 2 活张 -> 显示「库余 2 张可升【同顺】」并与「选中「同元素」」共存，活张归零立刻隐藏
      pushState(flushHand6, frostWicks, flushDeck2Outs);
      pill = ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))[0]!;
      expect(pill).toBeDefined();
      expect(pill.textContent).toBe('库余 2 张可升【同顺】');
      expect(pill.title).toContain('同元素顺子');
      expect(
        ribbon.findAll((el) => el.classList.contains('iw-build-ready-select-btn'))[0]?.textContent,
      ).toBe('选中「同元素」');

      pushState(flushHand6, frostWicks, flushDeadDeck);
      expect(ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))).toHaveLength(
        0,
      );

      // 4d. 0 灯芯 empty_starter 快路径同样支持 deckCards 活张失活即时刷新
      pushState(quadHand6, [], quadDeck3Outs);
      pill = ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))[0]!;
      expect(pill).toBeDefined();
      expect(pill.textContent).toBe('库余 3 张可升【五条】');

      pushState(quadHand6, [], quadDeadDeck);
      expect(ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))).toHaveLength(
        0,
      );

      // 4e. 满手 8/8 立即抑制升级胶囊
      pushState(quadHand8, shadowWicks, [
        ...quadDeck3Outs,
        mk('q_t4', 'thunder', 4),
        mk('q_s6', 'shadow', 6),
      ]);
      expect(ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))).toHaveLength(
        0,
      );

      // 4f. 零动态 innerHTML、零英文枚举泄漏、CSS 零 vw/vh 与零禁色
      pushState(flushHand6, frostWicks, flushDeck2Outs);
      const ribbonNodes = ribbon.findAll(() => true);
      expect(ribbonNodes.every((el) => el.innerHTML === '')).toBe(true);
      const englishEnumRe =
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|ink_seal|glaze)\b/i;
      expect(ribbon.allText()).not.toMatch(englishEnumRe);
      expect(
        ribbon.findAll((el) => el.classList.contains('iw-superset-upgrade-pill'))[0]!.title,
      ).not.toMatch(englishEnumRe);

      const injectedCss = doc.head.allText();
      expect(injectedCss).not.toMatch(/\d+(vw|vh)\b/i);
      const pillCssMatch =
        injectedCss.match(/\.iw-superset-upgrade-pill[^{]*\{[^}]*\}/)?.[0] ?? '';
      expect(pillCssMatch.length).toBeGreaterThan(0);
      expect(pillCssMatch).not.toMatch(
        /#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|red|orange/i,
      );
    } finally {
      handUI.destroy();
    }
  });

  it('[BUILD-UX-4] 子功能1：听牌「憋大牌 vs 现打乱按」倍差实算、无副作用向后兼容与 HandUI 听牌条/拆听警告 DOM 渲染', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const englishEnumRe =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|ink_seal|glaze|cinnabar|gold_wax)\b/i;

    // 1. 霜门同素听牌（4霜无对子）：不传 previewCtx 保持向后兼容（3 字段均为 undefined）
    const frostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostNoPairHand: readonly Card[] = [
      mk('ux4_f2', 'frost', 2),
      mk('ux4_f5', 'frost', 5),
      mk('ux4_f7', 'frost', 7),
      mk('ux4_f9', 'frost', 9),
      mk('ux4_e3', 'ember', 3),
      mk('ux4_t8', 'thunder', 8),
    ];
    const frostDeck: readonly Card[] = [
      ...frostNoPairHand,
      mk('ux4_dk_f4', 'frost', 4),
      mk('ux4_dk_f6', 'frost', 6),
      mk('ux4_dk_f10', 'frost', 10),
      mk('ux4_dk_e1', 'ember', 1),
    ];

    const compatCue = computeBuildNearReadyCue(
      frostNoPairHand,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      frostDeck,
    )!;
    expect(compatCue).not.toBeNull();
    expect(compatCue.deckOutCount).toBe(3);
    expect(compatCue.expectedTargetScore).toBeUndefined();
    expect(compatCue.mashReferenceScore).toBeUndefined();
    expect(compatCue.payoffRatioVsMash).toBeUndefined();

    // 传入 previewCtx（含只读冻结校验确保确定性无副作用）：实算预期单发分与相对现打倍差
    const frozenHand = Object.freeze(frostNoPairHand.map((c) => Object.freeze({ ...c })));
    const frozenWicks = Object.freeze(frostWicks.map((w) => Object.freeze({ ...w })));
    const frozenDeck = Object.freeze(frostDeck.map((c) => Object.freeze({ ...c })));
    const frozenCtx = Object.freeze({
      wicks: frozenWicks,
      deckCards: frozenDeck,
      nightNumber: 4,
      manualLevels: Object.freeze({ flush: 1 }),
    });

    const frostPayoffCue1 = computeBuildNearReadyCue(
      frozenHand,
      frozenWicks,
      WICKS_BY_ID,
      SECTS,
      frozenDeck,
      frozenCtx,
    )!;
    const frostPayoffCue2 = computeBuildNearReadyCue(
      frozenHand,
      frozenWicks,
      WICKS_BY_ID,
      SECTS,
      frozenDeck,
      frozenCtx,
    )!;
    expect(frostPayoffCue1).toEqual(frostPayoffCue2);
    expect(frostPayoffCue1.expectedTargetScore).toBeGreaterThan(0);
    expect(frostPayoffCue1.mashReferenceScore).toBeGreaterThan(0);
    expect(frostPayoffCue1.expectedTargetScore!).toBeGreaterThan(
      frostPayoffCue1.mashReferenceScore!,
    );
    expect(frostPayoffCue1.payoffRatioVsMash).toBe(
      Number(
        (frostPayoffCue1.expectedTargetScore! / frostPayoffCue1.mashReferenceScore!).toFixed(1),
      ),
    );
    expect(frostPayoffCue1.payoffRatioVsMash!).toBeGreaterThanOrEqual(5);

    // 诀谱升级提高预期单发分与倍差
    const frostLv5Cue = computeBuildNearReadyCue(
      frostNoPairHand,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      frostDeck,
      { wicks: frostWicks, deckCards: frostDeck, nightNumber: 4, manualLevels: { flush: 5 } },
    )!;
    expect(frostLv5Cue.expectedTargetScore!).toBeGreaterThan(frostPayoffCue1.expectedTargetScore!);
    expect(frostLv5Cue.payoffRatioVsMash!).toBeGreaterThan(frostPayoffCue1.payoffRatioVsMash!);

    // 2. 含非目标小对子时，mashReferenceScore 诚实采用非目标对子分（不虚高夸大倍差）
    const frostWithPairHand: readonly Card[] = [
      mk('ux4p_f7a', 'frost', 7),
      mk('ux4p_f7b', 'frost', 7),
      mk('ux4p_f3', 'frost', 3),
      mk('ux4p_f9', 'frost', 9),
      mk('ux4p_e2', 'ember', 2),
      mk('ux4p_t5', 'thunder', 5),
    ];
    const frostWithPairDeck: readonly Card[] = [
      ...frostWithPairHand,
      mk('ux4p_dk_f4', 'frost', 4),
      mk('ux4p_dk_f6', 'frost', 6),
    ];
    const pairPreviewScore = computeHandPreview(frostWithPairHand, [0, 1], {
      wicks: frostWicks,
      deckCards: frostWithPairDeck,
      nightNumber: 4,
    })!.estimatedScore;
    const frostWithPairCue = computeBuildNearReadyCue(
      frostWithPairHand,
      frostWicks,
      WICKS_BY_ID,
      SECTS,
      frostWithPairDeck,
      { wicks: frostWicks, deckCards: frostWithPairDeck, nightNumber: 4 },
    )!;
    expect(frostWithPairCue.mashReferenceScore).toBe(pairPreviewScore);
    expect(frostWithPairCue.expectedTargetScore!).toBeGreaterThan(pairPreviewScore);
    expect(frostWithPairCue.payoffRatioVsMash!).toBeGreaterThanOrEqual(1.5);

    // 3. 惊雷顺子听牌（有 deckCards 与无 deckCards 合成补张两条路径均实算且不夸大成同顺）
    const thunderWicks: readonly WickState[] = [
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const straightNearHand: readonly Card[] = [
      mk('ux4s_t3', 'thunder', 3),
      mk('ux4s_f4', 'frost', 4),
      mk('ux4s_e5', 'ember', 5),
      mk('ux4s_s6', 'shadow', 6),
      mk('ux4s_e9', 'ember', 9),
    ];
    const straightDeck: readonly Card[] = [
      ...straightNearHand,
      mk('ux4s_dk_f2', 'frost', 2),
      mk('ux4s_dk_t7', 'thunder', 7),
    ];
    const straightWithDeckCue = computeBuildNearReadyCue(
      straightNearHand,
      thunderWicks,
      WICKS_BY_ID,
      SECTS,
      straightDeck,
      { wicks: thunderWicks, deckCards: straightDeck, nightNumber: 3 },
    )!;
    expect(straightWithDeckCue.targetHandName).toBe('顺子');
    expect(straightWithDeckCue.deckOutCount).toBe(2);
    expect(straightWithDeckCue.expectedTargetScore).toBeGreaterThan(0);
    expect(straightWithDeckCue.payoffRatioVsMash!).toBeGreaterThanOrEqual(1.5);

    const straightNoDeckCue = computeBuildNearReadyCue(
      straightNearHand,
      thunderWicks,
      WICKS_BY_ID,
      SECTS,
      undefined,
      { wicks: thunderWicks, nightNumber: 3 },
    )!;
    expect(straightNoDeckCue.deckOutCount).toBeUndefined();
    expect(straightNoDeckCue.expectedTargetScore).toBeGreaterThan(0);
    expect(straightNoDeckCue.payoffRatioVsMash!).toBeGreaterThanOrEqual(1.5);

    // 4. 防夸大守卫：当对子等级远高于目标牌型导致 expectedTargetScore <= mashReferenceScore 时，payoffRatioVsMash 为 undefined
    const invertedCue = computeBuildNearReadyCue(
      frostWithPairHand,
      [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
      WICKS_BY_ID,
      SECTS,
      frostWithPairDeck,
      {
        wicks: [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
        deckCards: frostWithPairDeck,
        manualLevels: { pair: 20, flush: 1 },
      },
    );
    // 4 霜在断桥雪下已成同素，改用 3 霜含对子测试防夸大
    expect(invertedCue).toBeNull();
    const threeFrostWithPairHand: readonly Card[] = [
      mk('ux4i_f7a', 'frost', 7),
      mk('ux4i_f7b', 'frost', 7),
      mk('ux4i_f3', 'frost', 3),
      mk('ux4i_e2', 'ember', 2),
      mk('ux4i_t5', 'thunder', 5),
    ];
    const threeFrostDeck: readonly Card[] = [
      ...threeFrostWithPairHand,
      mk('ux4i_dk_f4', 'frost', 4),
    ];
    const noExaggerateCue = computeBuildNearReadyCue(
      threeFrostWithPairHand,
      [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
      WICKS_BY_ID,
      SECTS,
      threeFrostDeck,
      {
        wicks: [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
        deckCards: threeFrostDeck,
        manualLevels: { pair: 20, flush: 1 },
      },
    )!;
    expect(noExaggerateCue).not.toBeNull();
    expect(noExaggerateCue.expectedTargetScore!).toBeLessThanOrEqual(
      noExaggerateCue.mashReferenceScore!,
    );
    expect(noExaggerateCue.payoffRatioVsMash).toBeUndefined();

    // 5. HandUI DOM 闭环：有/无 deckCards 听牌条 + 拆听警告均展示纯中文倍差，且零英文枚举与零 innerHTML
    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      // 5a. 有 deckCards：.iw-hand-outs-pill 显示「库余 3 张 · 听成 ≈ ...（...×现打）」
      handUI.update({
        hand: frostNoPairHand,
        handLimit: 8,
        drawPileCount: 4,
        discardPileCount: 0,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: frostWicks,
        deckCards: frostDeck,
        nightNumber: 4,
      });
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      const outsPillWithDeck = ribbon.findAll((el) => el.classList.contains('iw-hand-outs-pill'))[0]!;
      expect(outsPillWithDeck).toBeDefined();
      expect(outsPillWithDeck.textContent).toMatch(/^库余 3 张 · 听成 ≈ [\d,]+（[\d.]+×现打）$/);

      // 点击 1 张霜牌拆听：.iw-preview-break-pill 带出「听成 ≈ ...（...×现打）」与库余张数
      root.findAll((el) => el.classList.contains('iw-card'))[0]!.click();
      const breakPillWithDeck = ribbon.findAll((el) =>
        el.classList.contains('iw-preview-break-pill'),
      )[0]!;
      expect(breakPillWithDeck).toBeDefined();
      expect(breakPillWithDeck.textContent).toContain('⚠ 拆散「同元素」听牌');
      expect(breakPillWithDeck.textContent).toContain('库余 3 张');
      expect(breakPillWithDeck.textContent).toMatch(/听成 ≈ [\d,]+（[\d.]+×现打）/);
      expect(breakPillWithDeck.textContent).not.toMatch(englishEnumRe);
      expect(breakPillWithDeck.title).not.toMatch(englishEnumRe);

      // 5b. 无 deckCards：听牌条单独用 .iw-hand-outs-pill 显示「听成 ≈ ...（...×现打）」，拆听警报同样带出倍差
      handUI.clearSelection();
      handUI.update({
        hand: straightNearHand,
        handLimit: 8,
        drawPileCount: 15,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: thunderWicks,
        nightNumber: 3,
      });
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      const outsPillNoDeck = ribbon.findAll((el) => el.classList.contains('iw-hand-outs-pill'))[0]!;
      expect(outsPillNoDeck).toBeDefined();
      expect(outsPillNoDeck.textContent).toMatch(/^听成 ≈ [\d,]+（[\d.]+×现打）$/);
      expect(outsPillNoDeck.textContent).not.toContain('库余');

      root.findAll((el) => el.classList.contains('iw-card'))[0]!.click();
      const breakPillNoDeck = ribbon.findAll((el) =>
        el.classList.contains('iw-preview-break-pill'),
      )[0]!;
      expect(breakPillNoDeck).toBeDefined();
      expect(breakPillNoDeck.textContent).toContain('⚠ 拆散「顺子」听牌');
      expect(breakPillNoDeck.textContent).toMatch(/听成 ≈ [\d,]+（[\d.]+×现打）/);

      // 5c. 倍差 < 1.5（防夸大态）回退纯库余胶囊「库余 1 张可听」与「⚠ 拆散「同元素」听牌（库余 1 张）」
      handUI.clearSelection();
      handUI.update({
        hand: threeFrostWithPairHand,
        handLimit: 8,
        drawPileCount: 1,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
        deckCards: threeFrostDeck,
        manualLevels: { pair: 20, flush: 1 },
        nightNumber: 3,
      });
      const fallbackOutsPill = ribbon.findAll((el) =>
        el.classList.contains('iw-hand-outs-pill'),
      )[0]!;
      expect(fallbackOutsPill.textContent).toBe('库余 1 张可听');
      root.findAll((el) => el.classList.contains('iw-card'))[0]!.click();
      const fallbackBreakPill = ribbon.findAll((el) =>
        el.classList.contains('iw-preview-break-pill'),
      )[0]!;
      expect(fallbackBreakPill.textContent).toBe('⚠ 拆散「同元素」听牌（库余 1 张）');

      // 5d. 零动态 innerHTML 与零英文枚举泄漏（同时验证空选听牌条全部节点与拆听胶囊零 innerHTML）
      expect(breakPillWithDeck.innerHTML).toBe('');
      expect(breakPillNoDeck.innerHTML).toBe('');
      expect(outsPillWithDeck.innerHTML).toBe('');
      expect(outsPillNoDeck.innerHTML).toBe('');
      expect(ribbon.allText()).not.toMatch(englishEnumRe);
      handUI.clearSelection();
      expect(ribbon.findAll(() => true).every((el) => el.innerHTML === '')).toBe(true);
      expect(ribbon.allText()).not.toMatch(englishEnumRe);
    } finally {
      handUI.destroy();
    }
  });

  it('[BUILD-UX-4] 子功能2：第 5 流派「孤烛 / 燃灰窑 / 泼墨全收（伴弃大散牌）」战内手牌引导、契标一键选中与前 4 路线零回归', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const englishEnumRe =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|ink_seal|glaze|cinnabar|gold_wax)\b/i;

    // 1. 纯燃灰窑（rules 为空）：从含小对子+墨封+琉璃的手牌精准挑出 5 张真实 high_card 伴弃（留琉璃、塞墨封、胜过单甩与弱对子）
    const ashKilnWicks: readonly WickState[] = [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }];
    const ashHand6: readonly Card[] = [
      mk('ak_e10_cin', 'ember', 10, 'cinnabar'),
      mk('ak_f9_glaze', 'frost', 9, 'glaze'),
      mk('ak_s6_ink', 'shadow', 6, 'ink_seal'),
      mk('ak_t4a', 'thunder', 4),
      mk('ak_f4b', 'frost', 4),
      mk('ak_e2', 'ember', 2),
      mk('ak_s1', 'shadow', 1),
    ];
    const ashCtx = { wicks: ashKilnWicks, nightNumber: 3 };
    const ashCue = computeBuildReadyHandCue(ashHand6, ashKilnWicks, WICKS_BY_ID, SECTS, ashCtx)!;
    expect(ashCue).not.toBeNull();
    expect(ashCue.buildBadge).toBe('推伴弃换牌');
    expect(ashCue.handType).toBe('high_card');
    expect(ashCue.readyLabel).toBe('满5伴弃');
    expect(ashCue.recommendedCardIds).toHaveLength(5);
    expect(ashCue.recommendedCardIds).toContain('ak_e10_cin');
    expect(ashCue.recommendedCardIds).toContain('ak_s6_ink');
    expect(ashCue.recommendedCardIds).not.toContain('ak_f9_glaze'); // 不白白把琉璃高牌当杂牌弃掉
    expect(ashCue.companionRatioVsSingle!).toBeGreaterThan(2);

    const ashPickedCards = ashCue.recommendedCardIds.map(
      (id) => ashHand6.find((c) => c.id === id)!,
    );
    const ashEval = evaluateHand(ashPickedCards);
    expect(ashEval.handType).toBe('high_card');
    expect(ashEval.scoringCards.map((c) => c.id)).toEqual(['ak_e10_cin']);
    expect(ashEval.nonScoringCards.some((c) => c.id === 'ak_s6_ink')).toBe(true);

    const ashSelectedIdx = ashCue.recommendedCardIds.map((id) =>
      ashHand6.findIndex((c) => c.id === id),
    );
    const ashDirectPreview = computeHandPreview(ashHand6, ashSelectedIdx, ashCtx)!;
    expect(ashCue.estimatedScore).toBe(ashDirectPreview.estimatedScore);
    expect(ashDirectPreview.betterHandHint).toBeNull();

    // 不传 previewCtx 同样可产出有效伴弃推荐
    const ashNoCtxCue = computeBuildReadyHandCue(ashHand6, ashKilnWicks)!;
    expect(ashNoCtxCue).not.toBeNull();
    expect(ashNoCtxCue.readyLabel).toBe('满5伴弃');
    expect(ashNoCtxCue.recommendedCardIds).toHaveLength(5);

    // 5 张手牌中含 1 对（仅 4 个不同点数）-> 自动产 4 张真实 high_card「满4伴弃」且严格胜过小对子
    const ashPairHand5: readonly Card[] = [
      mk('ak4_e10', 'ember', 10),
      mk('ak4_s7', 'shadow', 7),
      mk('ak4_t4a', 'thunder', 4),
      mk('ak4_f4b', 'frost', 4),
      mk('ak4_e2', 'ember', 2),
    ];
    const ash4Cue = computeBuildReadyHandCue(ashPairHand5, ashKilnWicks, WICKS_BY_ID, SECTS, ashCtx)!;
    expect(ash4Cue).not.toBeNull();
    expect(ash4Cue.readyLabel).toBe('满4伴弃');
    expect(ash4Cue.recommendedCardIds).toHaveLength(4);
    expect(
      evaluateHand(ash4Cue.recommendedCardIds.map((id) => ashPairHand5.find((c) => c.id === id)!))
        .handType,
    ).toBe('high_card');

    // 手牌不足 4 张时绝不误触发伴弃推荐
    expect(computeBuildReadyHandCue(ashPairHand5.slice(0, 3), ashKilnWicks)).toBeNull();

    // 2. 孤烛烬门（燃灰窑 + 烙印，2烬共鸣）：智能让朱砂烬 8 领衔计分而非被霜 9 抢走计分位
    const emberScorchWicks: readonly WickState[] = [
      { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
    ];
    const leadSelectHand: readonly Card[] = [
      mk('ls_f9', 'frost', 9),
      mk('ls_e8_cin', 'ember', 8, 'cinnabar'),
      mk('ls_t5', 'thunder', 5),
      mk('ls_s3', 'shadow', 3),
      mk('ls_f2', 'frost', 2),
      mk('ls_t1', 'thunder', 1),
    ];
    const scorchCtx = { wicks: emberScorchWicks, nightNumber: 4 };
    const scorchCue = computeBuildReadyHandCue(
      leadSelectHand,
      emberScorchWicks,
      WICKS_BY_ID,
      SECTS,
      scorchCtx,
    )!;
    expect(scorchCue).not.toBeNull();
    expect(scorchCue.handType).toBe('high_card');
    expect(scorchCue.readyLabel).toBe('满5伴弃');
    expect(scorchCue.recommendedCardIds).toContain('ls_e8_cin');
    expect(scorchCue.recommendedCardIds).not.toContain('ls_f9'); // 避开霜 9 抢位，让朱砂烬 8 领衔触发 3烬 + 余烬 + 烙印重触发

    // 3. 泼墨全收（rules 为空，allCardsScore = true）：挑出最高分 5 张散牌「满5泼墨散牌」
    const allInWicks: readonly WickState[] = [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }];
    const allInHand6: readonly Card[] = [
      mk('ai_e10_glaze', 'ember', 10, 'glaze'),
      mk('ai_f8_cin', 'frost', 8, 'cinnabar'),
      mk('ai_t6', 'thunder', 6),
      mk('ai_s4a', 'shadow', 4),
      mk('ai_e4b', 'ember', 4),
      mk('ai_f2', 'frost', 2),
    ];
    const allInCtx = { wicks: allInWicks, nightNumber: 3 };
    const allInCue = computeBuildReadyHandCue(
      allInHand6,
      allInWicks,
      WICKS_BY_ID,
      SECTS,
      allInCtx,
    )!;
    expect(allInCue).not.toBeNull();
    expect(allInCue.buildBadge).toBe('推大散牌');
    expect(allInCue.handType).toBe('high_card');
    expect(allInCue.readyLabel).toBe('满5泼墨散牌');
    expect(allInCue.recommendedCardIds).toHaveLength(5);
    expect(allInCue.recommendedCardIds).toContain('ai_e10_glaze');
    expect(allInCue.recommendedCardIds).toContain('ai_f8_cin');
    expect(allInCue.companionRatioVsSingle!).toBeGreaterThan(2);
    const allInEval = evaluateHand(
      allInCue.recommendedCardIds.map((id) => allInHand6.find((c) => c.id === id)!),
      { allCardsScore: true },
    );
    expect(allInEval.handType).toBe('high_card');
    const allInDirectPreview = computeHandPreview(
      allInHand6,
      allInCue.recommendedCardIds.map((id) => allInHand6.findIndex((c) => c.id === id)),
      allInCtx,
    )!;
    expect(allInCue.estimatedScore).toBe(allInDirectPreview.estimatedScore);
    expect(allInDirectPreview.betterHandHint).toBeNull();

    // 4. 若手牌中弱对子经高等级诀谱反超伴弃散牌，严格抑制不误推伴弃；且 9 张扩手牌路径同样精准挑出 5 张伴弃/泼墨散牌
    const pairBeatsCompanion = computeBuildReadyHandCue(
      ashPairHand5,
      ashKilnWicks,
      WICKS_BY_ID,
      SECTS,
      { wicks: ashKilnWicks, manualLevels: { pair: 40, high_card: 1 } },
    );
    expect(pairBeatsCompanion).toBeNull();

    const expandedHand9: readonly Card[] = [
      mk('ex_e10_cin', 'ember', 10, 'cinnabar'),
      mk('ex_f9_glaze', 'frost', 9, 'glaze'),
      mk('ex_s8_ink', 'shadow', 8, 'ink_seal'),
      mk('ex_t7', 'thunder', 7),
      mk('ex_f6', 'frost', 6),
      mk('ex_e4', 'ember', 4),
      mk('ex_s3', 'shadow', 3),
      mk('ex_t2', 'thunder', 2),
      mk('ex_f1', 'frost', 1),
    ];
    const ash9Cue = computeBuildReadyHandCue(expandedHand9, ashKilnWicks, WICKS_BY_ID, SECTS, ashCtx)!;
    expect(ash9Cue).not.toBeNull();
    expect(ash9Cue.readyLabel).toBe('满5伴弃');
    expect(ash9Cue.recommendedCardIds).toHaveLength(5);
    expect(ash9Cue.recommendedCardIds).toContain('ex_e10_cin');
    expect(ash9Cue.recommendedCardIds).toContain('ex_s8_ink');
    expect(ash9Cue.recommendedCardIds).not.toContain('ex_f9_glaze');
    expect(
      evaluateHand(ash9Cue.recommendedCardIds.map((id) => expandedHand9.find((c) => c.id === id)!))
        .handType,
    ).toBe('high_card');

    const allIn9Cue = computeBuildReadyHandCue(
      expandedHand9,
      allInWicks,
      WICKS_BY_ID,
      SECTS,
      allInCtx,
    )!;
    expect(allIn9Cue).not.toBeNull();
    expect(allIn9Cue.readyLabel).toBe('满5泼墨散牌');
    expect(allIn9Cue.recommendedCardIds).toHaveLength(5);
    expect(allIn9Cue.recommendedCardIds).toContain('ex_e10_cin');
    expect(allIn9Cue.recommendedCardIds).toContain('ex_f9_glaze');
    expect(
      evaluateHand(
        allIn9Cue.recommendedCardIds.map((id) => expandedHand9.find((c) => c.id === id)!),
        { allCardsScore: true },
      ).handType,
    ).toBe('high_card');

    // 5. HandUI DOM 闭环：燃灰窑 & 泼墨全收均点亮暖金 .is-build-rec + 「契」标 + 相对单甩倍差 + 一键选中无乒乓
    const { root } = createR2Dom();
    const onCast = vi.fn();
    const handUI = new HandUI({ bindGlobalContextMenu: false, onCast });
    handUI.mount(root as unknown as HTMLElement);
    try {
      // 5a. 燃灰窑 满5伴弃
      handUI.update({
        hand: ashHand6,
        handLimit: 8,
        drawPileCount: 16,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: ashKilnWicks,
        nightNumber: 3,
      });
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.findAll((el) => el.classList.contains('iw-build-ready-badge'))[0]!.textContent).toBe(
        '推伴弃换牌',
      );
      const readyHintText = ribbon.findAll((el) => el.classList.contains('iw-build-ready-hint'))[0]!
        .textContent;
      expect(readyHintText).toMatch(/手牌已齐【满5伴弃】\s*≈\s*[\d,]+（[\d.]+×单甩）/);

      const recCards = root.findAll((el) => el.classList.contains('is-build-rec'));
      expect(recCards).toHaveLength(5);
      const buildPips = root.findAll((el) => el.classList.contains('iw-card-build-pip'));
      expect(buildPips).toHaveLength(5);
      expect(buildPips.every((el) => el.textContent === '契')).toBe(true);

      const selectBtn = ribbon.findAll((el) =>
        el.classList.contains('iw-build-ready-select-btn'),
      )[0]!;
      expect(selectBtn.textContent).toBe('选中「满5伴弃」');
      selectBtn.click();
      expect(onCast).not.toHaveBeenCalled();
      expect(handUI.getSelectedHandIndices()).toHaveLength(5);
      expect(ribbon.classList.contains('is-synergy-hit')).toBe(true);
      expect(ribbon.findAll((el) => el.classList.contains('iw-preview-swap-btn'))).toHaveLength(0);

      // 5b. 泼墨全收 满5泼墨散牌
      handUI.clearSelection();
      handUI.update({
        hand: allInHand6,
        handLimit: 8,
        drawPileCount: 16,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: allInWicks,
        nightNumber: 3,
      });
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(
        ribbon.findAll((el) => el.classList.contains('iw-build-ready-hint'))[0]!.textContent,
      ).toMatch(/手牌已齐【满5泼墨散牌·蒸汽爆】\s*≈\s*[\d,]+（[\d.]+×单甩）/);
      const allInSelectBtn = ribbon.findAll((el) =>
        el.classList.contains('iw-build-ready-select-btn'),
      )[0]!;
      expect(allInSelectBtn.textContent).toBe('选中「满5泼墨散牌·蒸汽爆」');
      allInSelectBtn.click();
      expect(onCast).not.toHaveBeenCalled();
      expect(handUI.getSelectedHandIndices()).toHaveLength(5);
      expect(ribbon.classList.contains('is-synergy-hit')).toBe(true);

      // 5c. 零动态 innerHTML、零英文枚举泄漏（验证空选与选牌胶囊均无英文枚举）
      expect(ribbon.allText()).not.toMatch(englishEnumRe);
      handUI.clearSelection();
      expect(ribbon.findAll(() => true).every((el) => el.innerHTML === '')).toBe(true);
      expect(ribbon.allText()).not.toMatch(englishEnumRe);
    } finally {
      handUI.destroy();
    }
  });

  it('[FIX-DFS-9HAND] 9 张精确 DFS + 10–12 张启发式双漏判修复：6 霜含四条降档同素、葫芦降档同素与 2+2+1 融合五条（9/10 张全覆盖）', () => {
    const parseCard = (token: string, idx: number): Card => {
      const [er, sealRaw] = token.split(':');
      const elMap: Record<string, Card['element']> = {
        e: 'ember',
        f: 'frost',
        t: 'thunder',
        s: 'shadow',
      };
      return {
        id: `dfs9_${idx}_${token}`,
        element: elMap[er![0]!]!,
        rank: Number(er!.slice(1)) as Card['rank'],
        seal: (sealRaw ?? 'none') as Card['seal'],
      };
    };

    // 1. P1 最小复现：6 霜牌含 4 张 f6，存在合法 5 霜同元素（实算 67,500）
    const frost5Wicks: WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
    ];
    const frostManuals = { flush: 12 };
    const frostHand9 = [
      'f1:none',
      'f6:ink_seal',
      't1:none',
      't10:none',
      'f6:none',
      'f6:cinnabar',
      'f3:none',
      'f6:none',
      't6:gold_wax',
    ].map(parseCard);
    const frostHand10 = [...frostHand9, parseCard('e2:none', 99)];

    for (const hand of [frostHand9, frostHand10]) {
      const cue = computeBuildReadyHandCue(hand, frost5Wicks, undefined, undefined, {
        wicks: frost5Wicks,
        manualLevels: frostManuals,
      });
      expect(cue).not.toBeNull();
      expect(cue!.handType).toBe('flush');
      expect(cue!.estimatedScore).toBeGreaterThanOrEqual(67_500);
    }

    // 1b. 10 张启发式下的「同色葫芦 (3+2) → 5 张同元素」降档
    const frostFullHouseHand10 = [
      'f6:cinnabar',
      'f6:none',
      'f6:none',
      'f3:none',
      'f3:none',
      'f1:none',
      't2:none',
      't4:none',
      'e5:none',
      's7:none',
    ].map(parseCard);
    const fhDowngradeCue = computeBuildReadyHandCue(
      frostFullHouseHand10,
      frost5Wicks,
      undefined,
      undefined,
      { wicks: frost5Wicks, manualLevels: frostManuals },
    );
    expect(fhDowngradeCue).not.toBeNull();
    expect(fhDowngradeCue!.handType).toBe('flush');

    // 2A. P2 最小复现 A（shadow_5oak 2+2+1 融合五条：2×f8 + 2×t8 + 1×e8，显著胜过非融合五条）
    const shadowWicks: WickState[] = [
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
      { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
    ];
    const shadowManuals = { three_of_a_kind: 12 };
    const shadowHand9 = [
      'f8:none',
      'e8:none',
      'e7:none',
      's8:none',
      'e2:cinnabar',
      'e7:none',
      'f8:none',
      't8:gold_wax',
      't8:none',
    ].map(parseCard);
    const shadowHand10 = [...shadowHand9, parseCard('s3:none', 100)];

    for (const hand of [shadowHand9, shadowHand10]) {
      const cue = computeBuildReadyHandCue(hand, shadowWicks, undefined, undefined, {
        wicks: shadowWicks,
        manualLevels: shadowManuals,
      });
      expect(cue).not.toBeNull();
      expect(cue!.handType).toBe('five_of_a_kind');
      const picked = cue!.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!);
      const preview = computeHandPreview(
        hand,
        picked.map((c) => hand.indexOf(c)),
        { wicks: shadowWicks, manualLevels: shadowManuals },
      )!;
      // 必须命中 2×frost + 2×thunder 的融合五条（frost_thunder），而非少 30% 伤的非融合五条
      expect(preview.fusionType).toBe('frost_thunder');
      expect(cue!.estimatedScore).toBeGreaterThan(500_000);
    }

    // 2B. P2 最小复现 B（0 芯 starter 2+2+1 融合琉璃五条：2×e9 + 2×f9 + s9:glaze，实算 12,641 vs 旧 10,210）
    const starterHand9 = [
      's6:none',
      't9:none',
      'e9:none',
      's9:glaze',
      'e9:cinnabar',
      'e10:none',
      'f9:cinnabar',
      't1:gold_wax',
      'f9:none',
    ].map(parseCard);
    const starterHand10 = [...starterHand9, parseCard('t3:none', 101)];

    for (const hand of [starterHand9, starterHand10]) {
      const cue = computeStarterReadyHandCue(hand, { wicks: [] });
      expect(cue).not.toBeNull();
      expect(cue!.handType).toBe('five_of_a_kind');
      // 牌面分 9,724 × 蒸汽爆融合倍率 1.30 = 12,641（对比旧启发式非融合 10,210）
      expect(cue!.estimatedScore).toBeGreaterThanOrEqual(9_724);
      const picked = cue!.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!);
      expect(picked.some((c) => c.seal === 'glaze')).toBe(true);
      const preview = computeHandPreview(
        hand,
        picked.map((c) => hand.indexOf(c)),
        { wicks: [] },
      )!;
      expect(preview.fusionType).toBe('ember_frost');
      expect(Math.round(cue!.estimatedScore! * 1.3)).toBeGreaterThanOrEqual(12_641);
    }
  });

  it('[RT13-FIX-A] Round 13 牌局组红队审计回归：P1-1 伴弃法伤择优零乒乓 / P1-2 2烬伴弃与两对听牌互斥 / P1-3 听牌基准分与拆听倍差诚实化 / P2-1 余张过滤升档 / P2-3 跳电弧10张降档 / P3-2 泼墨融合名', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // =========================================================================
    // [P1-1] 场景 A：纯泼墨全收 [f10, f8, f6, e9, t5, t3] 必直推 2霜2雷1烬「霜雷破」(法伤 3,254)，选中后零乒乓
    // =========================================================================
    const allInWicks: readonly WickState[] = [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }];
    const p11HandA: readonly Card[] = [
      mk('rt13_a_f10', 'frost', 10),
      mk('rt13_a_f8', 'frost', 8),
      mk('rt13_a_f6', 'frost', 6),
      mk('rt13_a_e9', 'ember', 9),
      mk('rt13_a_t5', 'thunder', 5),
      mk('rt13_a_t3', 'thunder', 3),
    ];
    const p11CtxA = { wicks: allInWicks, nightNumber: 3 };
    const p11CueA = computeBuildReadyHandCue(p11HandA, allInWicks, WICKS_BY_ID, SECTS, p11CtxA)!;
    expect(p11CueA).not.toBeNull();
    expect(p11CueA.handType).toBe('high_card');
    expect(p11CueA.readyLabel).toBe('满5泼墨散牌');
    expect(p11CueA.fusionName).toBe('霜雷破');
    expect(new Set(p11CueA.recommendedCardIds)).toEqual(
      new Set(['rt13_a_f10', 'rt13_a_f8', 'rt13_a_e9', 'rt13_a_t5', 'rt13_a_t3']),
    );
    const p11PreviewA = computeHandPreview(
      p11HandA,
      p11CueA.recommendedCardIds.map((id) => p11HandA.findIndex((c) => c.id === id)),
      p11CtxA,
    )!;
    expect(p11PreviewA.fusionType).toBe('frost_thunder');
    expect(Math.round(p11PreviewA.estimatedScore * FUSION_META.frost_thunder.spellMultiplier)).toBe(
      3254,
    );
    expect(p11PreviewA.betterHandHint).toBeNull();

    // [P1-1] 场景 B：手牌存在法伤更高但牌面分略低的融合两对时，燃灰窑伴弃必须退让，绝不倒劝后被反手改选
    const ashOnlyWicks: readonly WickState[] = [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }];
    const p11HandB: readonly Card[] = [
      mk('rt13_b_f10', 'frost', 10),
      mk('rt13_b_t10', 'thunder', 10),
      mk('rt13_b_f9', 'frost', 9),
      mk('rt13_b_t9', 'thunder', 9),
      mk('rt13_b_s6', 'shadow', 6),
      mk('rt13_b_e4', 'ember', 4),
      mk('rt13_b_s2', 'shadow', 2),
    ];
    const p11CtxB = {
      wicks: ashOnlyWicks,
      nightNumber: 4,
      manualLevels: { two_pair: 8, high_card: 1 },
    };
    const p11FusionTwoPairPreview = computeHandPreview(p11HandB, [0, 1, 2, 3], p11CtxB)!;
    const p11CompanionPreview = computeHandPreview(p11HandB, [1, 2, 4, 5, 6], p11CtxB)!;
    expect(p11FusionTwoPairPreview.handType).toBe('two_pair');
    expect(p11FusionTwoPairPreview.fusionType).toBe('frost_thunder');
    expect(p11CompanionPreview.handType).toBe('high_card');
    // 确认该场景精确命中「融合两对牌面分 < 伴弃牌面分，但融合两对法伤 > 伴弃法伤」边界
    expect(p11FusionTwoPairPreview.estimatedScore).toBeLessThan(p11CompanionPreview.estimatedScore);
    expect(
      Math.round(
        p11FusionTwoPairPreview.estimatedScore * FUSION_META.frost_thunder.spellMultiplier,
      ),
    ).toBeGreaterThan(
      Math.round(p11CompanionPreview.estimatedScore * ELEMENT_META.thunder.spellMultiplier),
    );
    expect(
      computeBuildReadyHandCue(p11HandB, ashOnlyWicks, WICKS_BY_ID, SECTS, p11CtxB),
    ).toBeNull();

    // =========================================================================
    // [P1-2 & P1-4] 2 烬伴弃流 vs 纯 2 烬两对听牌优先级仲裁（零互搏 + 烙印不误判伴弃核心）
    // =========================================================================
    const emberAshWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
    ];
    const p12Hand: readonly Card[] = [
      mk('rt13_p12_e10', 'ember', 10),
      mk('rt13_p12_f7', 'frost', 7),
      mk('rt13_p12_t7', 'thunder', 7),
      mk('rt13_p12_s5', 'shadow', 5),
      mk('rt13_p12_f3', 'frost', 3),
      mk('rt13_p12_e1', 'ember', 1),
    ];
    const p12Deck: readonly Card[] = [
      ...p12Hand,
      mk('rt13_p12_dk_f10', 'frost', 10),
      mk('rt13_p12_dk_e10', 'ember', 10),
    ];
    const p12AshCtx = { wicks: emberAshWicks, deckCards: p12Deck, nightNumber: 3 };
    const p12AshReady = computeBuildReadyHandCue(
      p12Hand,
      emberAshWicks,
      WICKS_BY_ID,
      SECTS,
      p12AshCtx,
    )!;
    expect(p12AshReady).not.toBeNull();
    expect(p12AshReady.readyLabel).toBe('满5伴弃');
    expect(p12AshReady.recommendedCardIds).toHaveLength(5);
    // 同一手牌绝不同时产出两对听牌
    expect(
      computeBuildNearReadyCue(p12Hand, emberAshWicks, WICKS_BY_ID, SECTS, p12Deck, p12AshCtx),
    ).toBeNull();
    // 依次手动点选第 1 张、前 2 张、全部 5 张「契」牌，绝不弹出拆散「两对」听牌
    const p12RecIndices = p12AshReady.recommendedCardIds.map((id) =>
      p12Hand.findIndex((c) => c.id === id),
    );
    const p12Click1 = computeHandPreview(p12Hand, [p12RecIndices[0]!], p12AshCtx)!;
    const p12Click2 = computeHandPreview(
      p12Hand,
      [p12RecIndices[0]!, p12RecIndices[1]!],
      p12AshCtx,
    )!;
    const p12Click5 = computeHandPreview(p12Hand, p12RecIndices, p12AshCtx)!;
    expect(p12Click1.breaksNearReadyDraw).toBeNull();
    expect(p12Click2.breaksNearReadyDraw).toBeNull();
    expect(p12Click5.breaksNearReadyDraw).toBeNull();
    expect(p12Click5.betterHandHint).toBeNull();

    // 纯 2 烬（含烙印 wick_scorch_seal，非伴弃核心芯）：两对听牌生效时，伴弃必须退让
    const scorchProfile = deriveBuildTargetProfile([
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
    ]);
    expect(scorchProfile?.prefersCompanionDiscard ?? false).toBe(false);
    const pureTwoEmberWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
    ];
    const p12PureCtx = { wicks: pureTwoEmberWicks, deckCards: p12Deck, nightNumber: 3 };
    const p12PureNear = computeBuildNearReadyCue(
      p12Hand,
      pureTwoEmberWicks,
      WICKS_BY_ID,
      SECTS,
      p12Deck,
      p12PureCtx,
    )!;
    expect(p12PureNear).not.toBeNull();
    expect(p12PureNear.targetHandName).toBe('两对');
    expect(
      computeBuildReadyHandCue(p12Hand, pureTwoEmberWicks, WICKS_BY_ID, SECTS, p12PureCtx),
    ).toBeNull();

    // 混搭两对/重牌专精芯（双响 / 影随）时：两对听牌保留优先级，伴弃退让，绝不与两对听牌同时产出
    for (const specialistId of ['wick_double_echo', 'wick_shadow_follow'] as const) {
      const hybridWicks: readonly WickState[] = [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        {
          id: specialistId,
          sect: specialistId === 'wick_double_echo' ? 'misc' : 'shadow',
          stacks: 0,
        },
      ];
      const hybridCtx = { wicks: hybridWicks, deckCards: p12Deck, nightNumber: 4 };
      const hybridNear = computeBuildNearReadyCue(
        p12Hand,
        hybridWicks,
        WICKS_BY_ID,
        SECTS,
        p12Deck,
        hybridCtx,
      );
      expect(hybridNear).not.toBeNull();
      expect(hybridNear!.targetHandName).toBe('两对');
      expect(
        computeBuildReadyHandCue(p12Hand, hybridWicks, WICKS_BY_ID, SECTS, hybridCtx),
      ).toBeNull();
    }

    // =========================================================================
    // [P1-3] 听牌基准分覆盖两对/三条/泼墨散牌 + 拆听栏倍差严格与左侧现打分一致
    // =========================================================================
    // 3A. 2 影 [s8, e8, s5, e5, t2] 葫芦听牌基准分取两对（而非单对）
    const twoShadowWicks: readonly WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ];
    const shadowFhHand: readonly Card[] = [
      mk('rt13_sh_s8', 'shadow', 8),
      mk('rt13_sh_e8', 'ember', 8),
      mk('rt13_sh_s5', 'shadow', 5),
      mk('rt13_sh_e5', 'ember', 5),
      mk('rt13_sh_t2', 'thunder', 2),
    ];
    const shadowFhDeck: readonly Card[] = [
      ...shadowFhHand,
      mk('rt13_sh_dk_f8', 'frost', 8),
      mk('rt13_sh_dk_t5', 'thunder', 5),
    ];
    const shadowFhCtx = { wicks: twoShadowWicks, deckCards: shadowFhDeck, nightNumber: 3 };
    const shadowFhCue = computeBuildNearReadyCue(
      shadowFhHand,
      twoShadowWicks,
      WICKS_BY_ID,
      SECTS,
      shadowFhDeck,
      shadowFhCtx,
    )!;
    const shadowTwoPairScore = computeHandPreview(shadowFhHand, [0, 1, 2, 3], shadowFhCtx)!
      .estimatedScore;
    const shadowPairScore = computeHandPreview(shadowFhHand, [0, 1], shadowFhCtx)!.estimatedScore;
    expect(shadowTwoPairScore).toBeGreaterThan(shadowPairScore);
    expect(shadowFhCue.targetHandName).toBe('葫芦');
    expect(shadowFhCue.mashReferenceScore).toBe(shadowTwoPairScore);

    // 3B. 2 霜 [f8, f8, f8, f2, e5, t3] 选三条拆同素听牌：基准取三条分且拆听倍差严格按 expected / tripleScore
    const twoFrostWicks: readonly WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ];
    const frostTripleHand: readonly Card[] = [
      mk('rt13_ft_f8a', 'frost', 8),
      mk('rt13_ft_f8b', 'frost', 8),
      mk('rt13_ft_f8c', 'frost', 8),
      mk('rt13_ft_f2', 'frost', 2),
      mk('rt13_ft_e5', 'ember', 5),
      mk('rt13_ft_t3', 'thunder', 3),
    ];
    const frostTripleDeck: readonly Card[] = [
      ...frostTripleHand,
      mk('rt13_ft_dk_f4', 'frost', 4),
      mk('rt13_ft_dk_f9', 'frost', 9),
    ];
    const frostTripleCtx = {
      wicks: twoFrostWicks,
      deckCards: frostTripleDeck,
      nightNumber: 4,
      manualLevels: { flush: 4, three_of_a_kind: 1 },
    };
    const frostTripleNear = computeBuildNearReadyCue(
      frostTripleHand,
      twoFrostWicks,
      WICKS_BY_ID,
      SECTS,
      frostTripleDeck,
      frostTripleCtx,
    )!;
    const tripleBreakPreview = computeHandPreview(frostTripleHand, [0, 1, 2], frostTripleCtx)!;
    const pairScoreOnly = computeHandPreview(frostTripleHand, [0, 1], frostTripleCtx)!
      .estimatedScore;
    expect(tripleBreakPreview.handType).toBe('three_of_a_kind');
    expect(tripleBreakPreview.estimatedScore).toBeGreaterThan(pairScoreOnly);
    expect(frostTripleNear.mashReferenceScore).toBe(tripleBreakPreview.estimatedScore);
    expect(tripleBreakPreview.breaksNearReadyDraw).toBe('同元素');
    expect(tripleBreakPreview.nearReadyPayoffRatioVsMash).toBe(
      Number(
        (frostTripleNear.expectedTargetScore! / tripleBreakPreview.estimatedScore).toFixed(1),
      ),
    );
    // 若三条 Lv.4 反超 Lv.1 同素，严禁显示虚假 ×现打
    const invertedFrostCtx = {
      wicks: twoFrostWicks,
      deckCards: frostTripleDeck,
      nightNumber: 4,
      manualLevels: { three_of_a_kind: 4, flush: 1 },
    };
    const invertedBreakPreview = computeHandPreview(
      frostTripleHand,
      [0, 1, 2],
      invertedFrostCtx,
    )!;
    expect(invertedBreakPreview.breaksNearReadyDraw).toBe('同元素');
    expect(invertedBreakPreview.estimatedScore).toBeGreaterThanOrEqual(
      invertedBreakPreview.nearReadyExpectedTargetScore!,
    );
    expect(invertedBreakPreview.nearReadyPayoffRatioVsMash).toBeUndefined();

    // 3C. 泼墨全收 + 2 霜同素听牌：基准分计入 5 张泼墨散牌，不虚报 80×
    const allInFrostWicks: readonly WickState[] = [
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ];
    const allInFrostHand: readonly Card[] = [
      mk('rt13_af_f10', 'frost', 10),
      mk('rt13_af_f8', 'frost', 8),
      mk('rt13_af_f6', 'frost', 6),
      mk('rt13_af_f2', 'frost', 2),
      mk('rt13_af_e9', 'ember', 9),
      mk('rt13_af_t5', 'thunder', 5),
    ];
    const allInFrostDeck: readonly Card[] = [
      ...allInFrostHand,
      mk('rt13_af_dk_f4', 'frost', 4),
      mk('rt13_af_dk_f7', 'frost', 7),
    ];
    const allInFrostCtx = {
      wicks: allInFrostWicks,
      deckCards: allInFrostDeck,
      nightNumber: 4,
      manualLevels: { flush: 5 },
    };
    const allInFrostNear = computeBuildNearReadyCue(
      allInFrostHand,
      allInFrostWicks,
      WICKS_BY_ID,
      SECTS,
      allInFrostDeck,
      allInFrostCtx,
    )!;
    const allInFiveScore = computeHandPreview(allInFrostHand, [0, 1, 2, 3, 4], allInFrostCtx)!
      .estimatedScore;
    expect(allInFrostNear.targetHandName).toBe('同元素');
    expect(allInFrostNear.mashReferenceScore).toBeGreaterThanOrEqual(allInFiveScore);
    expect(allInFrostNear.payoffRatioVsMash ?? 0).toBeLessThan(10);

    // =========================================================================
    // [P2-1] 真实牌库余张过滤意外升档（同素过滤四条 + 顺子过滤同顺）
    // =========================================================================
    // 4A. [f6, f6, f6, f2] 同素听牌，牌库余张 [f6, f6, f9]（原中位数 f6 会变四条导致同素预估暴跌）
    const p21FlushHand: readonly Card[] = [
      mk('rt13_p21_f6a', 'frost', 6),
      mk('rt13_p21_f6b', 'frost', 6),
      mk('rt13_p21_f6c', 'frost', 6),
      mk('rt13_p21_f2', 'frost', 2),
      mk('rt13_p21_e5', 'ember', 5),
      mk('rt13_p21_t3', 'thunder', 3),
    ];
    const p21FlushDeck: readonly Card[] = [
      ...p21FlushHand,
      mk('rt13_p21_dk_f6a', 'frost', 6),
      mk('rt13_p21_dk_f6b', 'frost', 6),
      mk('rt13_p21_dk_f9', 'frost', 9),
    ];
    const p21FlushCtx = {
      wicks: twoFrostWicks,
      deckCards: p21FlushDeck,
      nightNumber: 5,
      manualLevels: { flush: 8, four_of_a_kind: 1 },
    };
    const p21FlushCue = computeBuildNearReadyCue(
      p21FlushHand,
      twoFrostWicks,
      WICKS_BY_ID,
      SECTS,
      p21FlushDeck,
      p21FlushCtx,
    )!;
    const expectedPureFlushScore = computeHandPreview(
      [...p21FlushHand.slice(0, 4), p21FlushDeck[p21FlushDeck.length - 1]!, p21FlushHand[4]!, p21FlushHand[5]!],
      [0, 1, 2, 3, 4],
      p21FlushCtx,
    )!.estimatedScore;
    expect(p21FlushCue.targetHandName).toBe('同元素');
    expect(p21FlushCue.expectedTargetScore).toBe(expectedPureFlushScore);

    // 4B. [f4, f5, f6, f7] 顺子听牌，牌库余张 [f8, f8, e8]（原中位数 f8 会升同顺失真）
    const twoThunderWicks: readonly WickState[] = [
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const p21StraightHand: readonly Card[] = [
      mk('rt13_p21_f4', 'frost', 4),
      mk('rt13_p21_f5', 'frost', 5),
      mk('rt13_p21_f6', 'frost', 6),
      mk('rt13_p21_f7', 'frost', 7),
      mk('rt13_p21_e2', 'ember', 2),
      mk('rt13_p21_t1', 'thunder', 1),
    ];
    const p21StraightDeck: readonly Card[] = [
      ...p21StraightHand,
      mk('rt13_p21_dk_f8a', 'frost', 8),
      mk('rt13_p21_dk_f8b', 'frost', 8),
      mk('rt13_p21_dk_t8', 'thunder', 8),
    ];
    const p21StraightCtx = {
      wicks: twoThunderWicks,
      deckCards: p21StraightDeck,
      nightNumber: 3,
      manualLevels: { straight: 1, straight_flush: 1 },
    };
    const p21StraightCue = computeBuildNearReadyCue(
      p21StraightHand,
      twoThunderWicks,
      WICKS_BY_ID,
      SECTS,
      p21StraightDeck,
      p21StraightCtx,
    )!;
    const expectedPureStraightScore = computeHandPreview(
      [
        ...p21StraightHand.slice(0, 4),
        p21StraightDeck[p21StraightDeck.length - 1]!,
        p21StraightHand[4]!,
        p21StraightHand[5]!,
      ],
      [0, 1, 2, 3, 4],
      p21StraightCtx,
    )!.estimatedScore;
    expect(p21StraightCue.targetHandName).toBe('顺子');
    expect(p21StraightCue.expectedTargetScore).toBe(expectedPureStraightScore);

    // =========================================================================
    // [P2-3] emitFlushWithDowngrade：跳电弧 (straightMaxGap=1) + 10 张手牌降档纯同素
    // （前 2 张 extras 均为 f5 无法打破跳顺，须遍历剩余同元素牌从最小点数端 f1 降档产出纯 flush）
    // =========================================================================
    const pureFlushOnlyCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      wick_rt13_pure_flush_only: {
        id: 'wick_rt13_pure_flush_only',
        name: '纯同素试灯',
        sect: 'frost',
        rarity: 'rare',
        category: 'conditional',
        price: 20,
        shortEffect: '纯同素×8',
        description: '仅对纯同元素牌型提供 ×8 总倍率（不含同元素顺子）。',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { handTypes: ['flush'] },
            mulMult: 8,
          },
        ],
      },
    };
    const skyBridgeFrostWicks: readonly WickState[] = [
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
      { id: 'wick_rt13_pure_flush_only', sect: 'frost', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
    ];
    const skyBridgeHand10: readonly Card[] = [
      mk('rt13_sb_f10', 'frost', 10),
      mk('rt13_sb_f9', 'frost', 9),
      mk('rt13_sb_f8', 'frost', 8),
      mk('rt13_sb_f7', 'frost', 7),
      mk('rt13_sb_f6', 'frost', 6),
      mk('rt13_sb_f5a', 'frost', 5),
      mk('rt13_sb_f5b', 'frost', 5),
      mk('rt13_sb_f1', 'frost', 1),
      mk('rt13_sb_e2', 'ember', 2),
      mk('rt13_sb_t3', 'thunder', 3),
    ];
    const skyBridgeCtx = {
      wicks: skyBridgeFrostWicks,
      wickCatalog: pureFlushOnlyCatalog,
      nightNumber: 5,
    };
    const skyBridgeCue = computeBuildReadyHandCue(
      skyBridgeHand10,
      skyBridgeFrostWicks,
      pureFlushOnlyCatalog,
      SECTS,
      skyBridgeCtx,
    )!;
    expect(skyBridgeCue).not.toBeNull();
    expect(skyBridgeCue.handType).toBe('flush');
    expect(skyBridgeCue.recommendedCardIds).toContain('rt13_sb_f1');
    const skyBridgePreview = computeHandPreview(
      skyBridgeHand10,
      skyBridgeCue.recommendedCardIds.map((id) => skyBridgeHand10.findIndex((c) => c.id === id)),
      skyBridgeCtx,
    )!;
    expect(skyBridgePreview.handType).toBe('flush');
    expect(skyBridgePreview.betterHandHint).toBeNull();

    // =========================================================================
    // [P3-2] HandUI 泼墨 2+2 融合名展示（不丢「·霜雷破」）
    // =========================================================================
    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      handUI.update({
        hand: p11HandA,
        handLimit: 8,
        drawPileCount: 16,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: allInWicks,
        nightNumber: 3,
      });
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      const hintText = ribbon.findAll((el) => el.classList.contains('iw-build-ready-hint'))[0]!
        .textContent;
      expect(hintText).toContain('手牌已齐【满5泼墨散牌·霜雷破】');
      const selectBtn = ribbon.findAll((el) =>
        el.classList.contains('iw-build-ready-select-btn'),
      )[0]!;
      expect(selectBtn.textContent).toBe('选中「满5泼墨散牌·霜雷破」');
      selectBtn.click();
      expect(handUI.getSelectedHandIndices()).toHaveLength(5);
      expect(ribbon.findAll((el) => el.classList.contains('iw-preview-swap-btn'))).toHaveLength(0);
    } finally {
      handUI.destroy();
    }
  });

  it('[QA-FIX-EXTRACAST] 听牌倍差计入 (1 + extraCasts) 连放（双响两对/天鼓芯顺子），且 5 杂 Lv.15 同源继承显示 Lv.15+1(承) 与 5 杂临时 +1 提示', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    // =========================================================================
    // 1. [P1-2A] 双响（wick_double_echo）两对听牌 + 选对子拆听均计入 (1 + extraCasts)
    // =========================================================================
    const doubleEchoWicks: readonly WickState[] = [
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    ];
    const doubleEchoHand: readonly Card[] = [
      mk('qa_de_e8', 'ember', 8),
      mk('qa_de_f8', 'frost', 8),
      mk('qa_de_e6', 'ember', 6),
      mk('qa_de_t3', 'thunder', 3),
      mk('qa_de_s1', 'shadow', 1),
    ];
    const doubleEchoDrawCard = mk('qa_de_dk_f6', 'frost', 6);
    const doubleEchoDeck: readonly Card[] = [...doubleEchoHand, doubleEchoDrawCard];
    const doubleEchoCtx = {
      wicks: doubleEchoWicks,
      deckCards: doubleEchoDeck,
      nightNumber: 3,
    };

    const doubleEchoCompleted = computeHandPreview(
      [doubleEchoHand[0]!, doubleEchoHand[1]!, doubleEchoHand[2]!, doubleEchoDrawCard, doubleEchoHand[3]!, doubleEchoHand[4]!],
      [0, 1, 2, 3],
      doubleEchoCtx,
    )!;
    expect(doubleEchoCompleted.handType).toBe('two_pair');
    expect(doubleEchoCompleted.extraCasts).toBe(1);
    const expectedDoubleEchoTarget =
      doubleEchoCompleted.estimatedScore * (1 + doubleEchoCompleted.extraCasts);

    const doubleEchoPairPreview = computeHandPreview(doubleEchoHand, [0, 1], doubleEchoCtx)!;
    expect(doubleEchoPairPreview.handType).toBe('pair');
    expect(doubleEchoPairPreview.extraCasts).toBe(0);
    const expectedDoubleEchoRatio = Number(
      (expectedDoubleEchoTarget / doubleEchoPairPreview.estimatedScore).toFixed(1),
    );

    const doubleEchoNear = computeBuildNearReadyCue(
      doubleEchoHand,
      doubleEchoWicks,
      WICKS_BY_ID,
      SECTS,
      doubleEchoDeck,
      doubleEchoCtx,
    )!;
    expect(doubleEchoNear).not.toBeNull();
    expect(doubleEchoNear.targetHandName).toBe('两对');
    expect(doubleEchoNear.deckOutCount).toBe(1);
    expect(doubleEchoNear.expectedTargetScore).toBe(expectedDoubleEchoTarget);
    expect(doubleEchoNear.mashReferenceScore).toBe(doubleEchoPairPreview.estimatedScore);
    expect(doubleEchoNear.payoffRatioVsMash).toBe(expectedDoubleEchoRatio);
    expect(doubleEchoNear.payoffRatioVsMash!).toBeGreaterThanOrEqual(1.5);

    // 选 [烬8, 霜8] 对子拆听：拆听预期分与倍差与空选口径完全对齐
    expect(doubleEchoPairPreview.breaksNearReadyDraw).toBe('两对');
    expect(doubleEchoPairPreview.nearReadyExpectedTargetScore).toBe(expectedDoubleEchoTarget);
    expect(doubleEchoPairPreview.nearReadyPayoffRatioVsMash).toBe(expectedDoubleEchoRatio);

    // =========================================================================
    // 2. [P1-2B] 天鼓芯（wick_heaven_drum）顺子听牌连放 extraCasts=1
    // =========================================================================
    const heavenDrumWicks: readonly WickState[] = [
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ];
    const heavenDrumHand: readonly Card[] = [
      mk('qa_hd_t4', 'thunder', 4),
      mk('qa_hd_e4', 'ember', 4),
      mk('qa_hd_f5', 'frost', 5),
      mk('qa_hd_s6', 'shadow', 6),
      mk('qa_hd_e7', 'ember', 7),
      mk('qa_hd_s1', 'shadow', 1),
    ];
    const heavenDrumDrawCard = mk('qa_hd_dk_f8', 'frost', 8);
    const heavenDrumDeck: readonly Card[] = [...heavenDrumHand, heavenDrumDrawCard];
    const heavenDrumCtx = {
      wicks: heavenDrumWicks,
      deckCards: heavenDrumDeck,
      nightNumber: 5,
    };

    const heavenDrumCompleted = computeHandPreview(
      [
        heavenDrumHand[0]!,
        heavenDrumHand[2]!,
        heavenDrumHand[3]!,
        heavenDrumHand[4]!,
        heavenDrumDrawCard,
        heavenDrumHand[1]!,
        heavenDrumHand[5]!,
      ],
      [0, 1, 2, 3, 4],
      heavenDrumCtx,
    )!;
    expect(heavenDrumCompleted.handType).toBe('straight');
    expect(heavenDrumCompleted.extraCasts).toBe(1);
    const expectedHeavenDrumTarget =
      heavenDrumCompleted.estimatedScore * (1 + heavenDrumCompleted.extraCasts);

    const heavenDrumPairPreview = computeHandPreview(heavenDrumHand, [0, 1], heavenDrumCtx)!;
    expect(heavenDrumPairPreview.handType).toBe('pair');
    expect(heavenDrumPairPreview.extraCasts).toBe(0);
    const expectedHeavenDrumRatio = Number(
      (expectedHeavenDrumTarget / heavenDrumPairPreview.estimatedScore).toFixed(1),
    );

    const heavenDrumNear = computeBuildNearReadyCue(
      heavenDrumHand,
      heavenDrumWicks,
      WICKS_BY_ID,
      SECTS,
      heavenDrumDeck,
      heavenDrumCtx,
    )!;
    expect(heavenDrumNear).not.toBeNull();
    expect(heavenDrumNear.targetHandName).toBe('顺子');
    expect(heavenDrumNear.deckOutCount).toBe(1);
    expect(heavenDrumNear.expectedTargetScore).toBe(expectedHeavenDrumTarget);
    expect(heavenDrumNear.mashReferenceScore).toBe(heavenDrumPairPreview.estimatedScore);
    expect(heavenDrumNear.payoffRatioVsMash).toBe(expectedHeavenDrumRatio);
    expect(heavenDrumNear.payoffRatioVsMash!).toBeGreaterThanOrEqual(1.5);
    expect(heavenDrumPairPreview.breaksNearReadyDraw).toBe('顺子');
    expect(heavenDrumPairPreview.nearReadyExpectedTargetScore).toBe(expectedHeavenDrumTarget);
    expect(heavenDrumPairPreview.nearReadyPayoffRatioVsMash).toBe(expectedHeavenDrumRatio);

    // =========================================================================
    // 3. [P3-3] 5 杂（墨海通玄 +1）+ Lv.15 同源继承 HandPreviewModel & HandUI
    // =========================================================================
    const fiveMiscWicks: readonly WickState[] = [
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
    ];
    const fourMiscWicks = fiveMiscWicks.slice(0, 4);
    const quintHand: readonly Card[] = [
      mk('qa_q_e9a', 'ember', 9),
      mk('qa_q_f9', 'frost', 9),
      mk('qa_q_t9', 'thunder', 9),
      mk('qa_q_s9', 'shadow', 9),
      mk('qa_q_e9b', 'ember', 9),
    ];
    const capManualLevels = {
      three_of_a_kind: 15,
      five_of_a_kind: 1,
    } as const;

    const misc5InheritPreview = computeHandPreview(quintHand, [0, 1, 2, 3, 4], {
      wicks: fiveMiscWicks,
      manualLevels: capManualLevels,
      nightNumber: 12,
    })!;
    expect(misc5InheritPreview.handType).toBe('five_of_a_kind');
    expect(misc5InheritPreview.level).toBe(16);
    expect(misc5InheritPreview.ownLevel).toBe(1);
    expect(misc5InheritPreview.inheritedFrom).toBe('three_of_a_kind');
    expect(misc5InheritPreview.inheritedLevel).toBe(15);
    expect(misc5InheritPreview.tempLevelBonus).toBe(1);

    const misc4InheritPreview = computeHandPreview(quintHand, [0, 1, 2, 3, 4], {
      wicks: fourMiscWicks,
      manualLevels: capManualLevels,
      nightNumber: 12,
    })!;
    expect(misc4InheritPreview.level).toBe(15);
    expect(misc4InheritPreview.inheritedFrom).toBe('three_of_a_kind');
    expect(misc4InheritPreview.tempLevelBonus).toBeUndefined();

    // HandUI DOM 全链路验证：双响空选/拆听 + 天鼓芯空选/拆听 + 5 杂 Lv.15+1(承) 与非 5 杂对照
    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;

      // 3A. 双响空选听牌条与选 [烬8, 霜8] 拆听均显示连放预期分与倍差
      handUI.update({
        hand: doubleEchoHand,
        handLimit: 8,
        drawPileCount: 1,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: doubleEchoWicks,
        deckCards: doubleEchoDeck,
        nightNumber: 3,
      });
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      const deOutsPill = ribbon.findAll((el) => el.classList.contains('iw-hand-outs-pill'))[0]!;
      expect(deOutsPill.textContent).toContain(
        `听成 ≈ ${expectedDoubleEchoTarget.toLocaleString('en-US')}（`,
      );
      expect(deOutsPill.textContent).toMatch(/（[\d.]+×现打）$/);

      const deCards = root.findAll((el) => el.classList.contains('iw-card'));
      deCards[0]!.click();
      deCards[1]!.click();
      const deBreakPill = ribbon.findAll((el) =>
        el.classList.contains('iw-preview-break-pill'),
      )[0]!;
      expect(deBreakPill.textContent).toContain('⚠ 拆散「两对」听牌');
      expect(deBreakPill.textContent).toContain(
        `听成 ≈ ${expectedDoubleEchoTarget.toLocaleString('en-US')}（`,
      );
      expect(deBreakPill.textContent).toMatch(/（[\d.]+×现打）$/);

      // 3B. 天鼓芯空选听牌条与选 [雷4, 烬4] 拆听均显示顺子连放预期分与倍差
      handUI.clearSelection();
      handUI.update({
        hand: heavenDrumHand,
        handLimit: 8,
        drawPileCount: 1,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: heavenDrumWicks,
        deckCards: heavenDrumDeck,
        nightNumber: 5,
      });
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      const hdOutsPill = ribbon.findAll((el) => el.classList.contains('iw-hand-outs-pill'))[0]!;
      expect(hdOutsPill.textContent).toContain(
        `听成 ≈ ${expectedHeavenDrumTarget.toLocaleString('en-US')}（`,
      );
      expect(hdOutsPill.textContent).toMatch(/（[\d.]+×现打）$/);

      const hdCards = root.findAll((el) => el.classList.contains('iw-card'));
      hdCards[0]!.click();
      hdCards[1]!.click();
      const hdBreakPill = ribbon.findAll((el) =>
        el.classList.contains('iw-preview-break-pill'),
      )[0]!;
      expect(hdBreakPill.textContent).toContain('⚠ 拆散「顺子」听牌');
      expect(hdBreakPill.textContent).toContain(
        `听成 ≈ ${expectedHeavenDrumTarget.toLocaleString('en-US')}（`,
      );
      expect(hdBreakPill.textContent).toMatch(/（[\d.]+×现打）$/);

      // 3C. 5 杂 Lv.15 同源继承显示 Lv.15+1(承)，title 注明「含 5 杂临时 +1 级」
      handUI.clearSelection();
      handUI.update({
        hand: quintHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: fiveMiscWicks,
        manualLevels: capManualLevels,
        nightNumber: 12,
      });
      const qCards = root.findAll((el) => el.classList.contains('iw-card'));
      for (let i = 0; i < 5; i++) qCards[i]!.click();
      const lvElMisc5Inherit = ribbon.findAll((el) => el.classList.contains('iw-preview-lv'))[0]!;
      expect(lvElMisc5Inherit.textContent).toBe('Lv.15+1(承)');
      expect(lvElMisc5Inherit.title).toContain('含 5 杂临时 +1 级');
      expect(lvElMisc5Inherit.title).toContain('自身 Lv.1');
      expect(lvElMisc5Inherit.title).toContain('三条');
      expect(lvElMisc5Inherit.title).toContain('Lv.15');

      // 5 杂非继承自身 Lv.15：显示 Lv.15+1 且 title 注明「含 5 杂临时 +1 级」
      handUI.clearSelection();
      for (let i = 0; i < 3; i++) qCards[i]!.click();
      const lvElMisc5Own = ribbon.findAll((el) => el.classList.contains('iw-preview-lv'))[0]!;
      expect(lvElMisc5Own.textContent).toBe('Lv.15+1');
      expect(lvElMisc5Own.title).toContain('含 5 杂临时 +1 级');

      // 非 5 杂（4 杂）对照：继承保持原 Lv.15(承) 且不含 5 杂临时文案；非继承保持原 Lv.15
      handUI.update({
        hand: quintHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: fourMiscWicks,
        manualLevels: capManualLevels,
        nightNumber: 12,
      });
      const lvElMisc4Own = ribbon.findAll((el) => el.classList.contains('iw-preview-lv'))[0]!;
      expect(lvElMisc4Own.textContent).toBe('Lv.15');
      expect(lvElMisc4Own.title).toBe('');

      const qCards4 = root.findAll((el) => el.classList.contains('iw-card'));
      qCards4[3]!.click();
      qCards4[4]!.click();
      const lvElMisc4Inherit = ribbon.findAll((el) => el.classList.contains('iw-preview-lv'))[0]!;
      expect(lvElMisc4Inherit.textContent).toBe('Lv.15(承)');
      expect(lvElMisc4Inherit.title).not.toContain('5 杂临时');
    } finally {
      handUI.destroy();
    }
  });

  it('[U1] HandUI 动态遥测按灯芯真实依赖拼键 + previewEl DOM 稳定保活防吞点击（并反验守财灯/燃灰窑/三才阵芯/损血芯实时刷新）', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;

      // 1. 常规霜/雷灯芯（不消费 inkDrops / missingHpPct / frozenTargetCount）：
      //    空选成牌「选中...」按钮节点引用在连续 5 次动态遥测变化期间 100% 保活（零 replaceChildren 吞点击）
      const frostWicks: readonly WickState[] = [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ];
      const readyFrostHand: readonly Card[] = [
        mk('u1_f1', 'frost', 2),
        mk('u1_f2', 'frost', 5),
        mk('u1_f3', 'frost', 7),
        mk('u1_f4', 'frost', 9),
        mk('u1_e3', 'ember', 3),
        mk('u1_t8', 'thunder', 8),
      ];
      const stableDeck: readonly Card[] = [
        ...readyFrostHand,
        mk('u1_dk1', 'frost', 4),
        mk('u1_dk2', 'frost', 10),
        mk('u1_dk3', 'ember', 6),
        mk('u1_dk4', 'shadow', 7),
      ];
      const baseReadyState = {
        hand: readyFrostHand,
        handLimit: 8,
        drawPileCount: 4,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: frostWicks,
        deckCards: stableDeck,
        nightNumber: 6,
        inkDrops: 10,
        missingHpPct: 0.01,
        frozenTargetCount: 0,
        dashesRecently: 0,
        burnedThisNight: 0,
      };
      handUI.update(baseReadyState);
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      const selectBtnBefore = ribbon.findAll((el) =>
        el.classList.contains('iw-build-ready-select-btn'),
      )[0]!;
      expect(selectBtnBefore).toBeDefined();
      expect(selectBtnBefore.textContent).toContain('选中');

      const telemetryTicks = [
        { inkDrops: 11, missingHpPct: 0.014, frozenTargetCount: 1, dashesRecently: 1, burnedThisNight: 1 },
        { inkDrops: 15, missingHpPct: 0.019, frozenTargetCount: 2, dashesRecently: 2, burnedThisNight: 2 },
        { inkDrops: 18, missingHpPct: 0.021, frozenTargetCount: 2, dashesRecently: 1, burnedThisNight: 3 },
        { inkDrops: 22, missingHpPct: 0.023, frozenTargetCount: 0, dashesRecently: 0, burnedThisNight: 4 },
        { inkDrops: 27, missingHpPct: 14.8, frozenTargetCount: 3, dashesRecently: 2, burnedThisNight: 5 },
      ] as const;
      for (let i = 0; i < telemetryTicks.length; i++) {
        handUI.update({
          ...baseReadyState,
          ...telemetryTicks[i]!,
          drawProgress: 0.25 + i * 0.1,
        });
        const selectBtnAfter = ribbon.findAll((el) =>
          el.classList.contains('iw-build-ready-select-btn'),
        )[0]!;
        expect(selectBtnAfter).toBe(selectBtnBefore);
      }

      // 2. 空选听牌态「保核过牌」按钮同样在连续 5 次动态遥测变化期间保持同一 DOM 节点引用
      const nearFrostHand: readonly Card[] = [
        mk('u1_nf1', 'frost', 2),
        mk('u1_nf2', 'frost', 5),
        mk('u1_nf3', 'frost', 9),
        mk('u1_ne4', 'ember', 4),
        mk('u1_nt7', 'thunder', 7),
        mk('u1_ns10', 'shadow', 10),
      ];
      const nearDeck: readonly Card[] = [
        ...nearFrostHand,
        mk('u1_ndk1', 'frost', 6),
        mk('u1_ndk2', 'frost', 8),
        mk('u1_ndk3', 'ember', 3),
      ];
      const baseNearState = {
        hand: nearFrostHand,
        handLimit: 8,
        drawPileCount: 3,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: frostWicks,
        deckCards: nearDeck,
        nightNumber: 6,
        inkDrops: 10,
        missingHpPct: 0.01,
        frozenTargetCount: 0,
      };
      handUI.update(baseNearState);
      expect(ribbon.classList.contains('is-build-near')).toBe(true);
      const cycleBtnBefore = ribbon.findAll((el) =>
        el.classList.contains('iw-hand-cycle-btn'),
      )[0]!;
      expect(cycleBtnBefore).toBeDefined();
      expect(cycleBtnBefore.textContent).toContain('保核过牌');

      for (let i = 0; i < telemetryTicks.length; i++) {
        handUI.update({
          ...baseNearState,
          ...telemetryTicks[i]!,
          drawProgress: 0.3 + i * 0.1,
        });
        const cycleBtnAfter = ribbon.findAll((el) =>
          el.classList.contains('iw-hand-cycle-btn'),
        )[0]!;
        expect(cycleBtnAfter).toBe(cycleBtnBefore);
      }

      // 3. 选中弱散牌时的「改选...」按钮同样不被无关遥测变化销毁重建
      handUI.update(baseReadyState);
      const readyCardNodes = root.findAll((el) => el.classList.contains('iw-card'));
      readyCardNodes[4]!.click(); // 仅选 u1_e3 单张弱散牌 -> 出现「改选「同元素」」按钮
      const swapBtnBefore = ribbon.findAll((el) =>
        el.classList.contains('iw-preview-swap-btn'),
      )[0]!;
      expect(swapBtnBefore).toBeDefined();
      expect(swapBtnBefore.textContent).toContain('改选');
      for (let i = 0; i < telemetryTicks.length; i++) {
        handUI.update({
          ...baseReadyState,
          ...telemetryTicks[i]!,
          drawProgress: 0.35 + i * 0.1,
        });
        const swapBtnAfter = ribbon.findAll((el) =>
          el.classList.contains('iw-preview-swap-btn'),
        )[0]!;
        expect(swapBtnAfter).toBe(swapBtnBefore);
      }

      // 4. 反向验证：装「守财灯」wick_miser_lamp（消费 inkDrops）时：
      //    (a) 同一档位（10 → 15 均 +1 倍）不破坏预览 DOM 引用；
      //    (b) 跨档位（10 → 100）必须实时刷新预估分数！
      handUI.clearSelection();
      const miserHand: readonly Card[] = [
        mk('u1_m1', 'ember', 6),
        mk('u1_m2', 'frost', 6),
        mk('u1_m3', 'thunder', 4),
      ];
      const miserWicks: readonly WickState[] = [
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      ];
      handUI.update({
        hand: miserHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: miserWicks,
        inkDrops: 10,
        nightNumber: 4,
      });
      const miserCards = root.findAll((el) => el.classList.contains('iw-card'));
      miserCards[0]!.click();
      miserCards[1]!.click();
      const scoreEl10 = ribbon.findAll((el) => el.classList.contains('iw-approx-score'))[0]!;
      const score10 = Number(scoreEl10.textContent);
      expect(score10).toBeGreaterThan(0);

      // 10 → 15 同档位（floor(ink/10) 仍为 1）：分值不变且 DOM 节点保活
      handUI.update({
        hand: miserHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: miserWicks,
        inkDrops: 15,
        nightNumber: 4,
      });
      const scoreEl15 = ribbon.findAll((el) => el.classList.contains('iw-approx-score'))[0]!;
      expect(scoreEl15).toBe(scoreEl10);
      expect(Number(scoreEl15.textContent)).toBe(score10);

      // 15 → 100 跨档位：必须实时刷新预估分
      handUI.update({
        hand: miserHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.4,
        castCooldownRemaining: 0,
        wicks: miserWicks,
        inkDrops: 100,
        nightNumber: 4,
      });
      const score100 = Number(
        ribbon.findAll((el) => el.classList.contains('iw-approx-score'))[0]!.textContent,
      );
      expect(score100).toBeGreaterThan(score10);

      // 5. 反向验证：自定义 per_missing_hp_pct 灯芯消费 missingHpPct 时实时刷新预估分
      const bloodWickDef: WickDefinition = {
        id: 'wick_test_blood_mult',
        name: '测试血灯',
        sect: 'shadow',
        rarity: 'rare',
        category: 'scaling',
        price: 20,
        shortEffect: '每损10%血+2倍',
        description: '测试用损血倍率灯芯',
        flavor: '测试',
        scoringRules: [
          {
            phase: 'on_score',
            dynamic: { kind: 'per_missing_hp_pct', perPct: 10, addMult: 2, max: 20 },
          },
        ],
      };
      const customCatalog = { ...WICKS_BY_ID, [bloodWickDef.id]: bloodWickDef };
      const bloodWicks: readonly WickState[] = [
        { id: bloodWickDef.id, sect: 'shadow', stacks: 0 },
      ];
      handUI.update({
        hand: miserHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.4,
        castCooldownRemaining: 0,
        wicks: bloodWicks,
        wickCatalog: customCatalog,
        missingHpPct: 0,
        nightNumber: 4,
      });
      const bloodScore0 = Number(
        ribbon.findAll((el) => el.classList.contains('iw-approx-score'))[0]!.textContent,
      );
      handUI.update({
        hand: miserHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.5,
        castCooldownRemaining: 0,
        wicks: bloodWicks,
        wickCatalog: customCatalog,
        missingHpPct: 50,
        nightNumber: 4,
      });
      const bloodScore50 = Number(
        ribbon.findAll((el) => el.classList.contains('iw-approx-score'))[0]!.textContent,
      );
      expect(bloodScore50).toBeGreaterThan(bloodScore0);
    } finally {
      handUI.destroy();
    }
  });

  it('[N1-3 CSS] 商店顶部停靠纸条 (.is-shop-docked) 不再在 .iw-shop-scroll 底部白吃 84px 留白', () => {
    const { doc } = createR2Dom();
    injectInkwickStyles(doc as unknown as Document);
    const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
    expect(css).toContain(
      '#ui-root:has(.iw-onboarding-slip.is-shop.is-visible:not(.is-shop-docked)) .iw-shop-scroll {\n  padding-bottom: 84px;\n}',
    );
    expect(css).not.toContain(
      '#ui-root:has(.iw-onboarding-slip.is-shop.is-visible) .iw-shop-scroll',
    );
  });

  it('[N1-3 Tutorial] 第一夜教学 completed=true 后不再拦截首夜推荐与 8/8 满手燃尽提示，仅在无成牌且未满手时保留收尾条', () => {
    const mk = (
      id: string,
      element: Card['element'],
      rank: Card['rank'],
      seal: Card['seal'] = 'none',
    ): Card => ({ id, element, rank, seal });

    const { root } = createR2Dom();
    const handUI = new HandUI({ bindGlobalContextMenu: false });
    handUI.mount(root as unknown as HTMLElement);
    try {
      const ribbon = root.findAll((el) => el.classList.contains('iw-preview-ribbon'))[0]!;

      // A. completed=true + 手牌含对子：让位给「首夜推荐」与一键选中按钮及「契」标
      const pairHand: readonly Card[] = [
        mk('n1_p1', 'ember', 6),
        mk('n1_p2', 'frost', 6),
        mk('n1_p3', 'thunder', 2),
        mk('n1_p4', 'shadow', 9),
      ];
      const doneGuide = computeNight1TutorialGuidance(pairHand, {
        pairCast: true,
        straightCast: true,
      });
      expect(doneGuide.completed).toBe(true);

      handUI.update({
        hand: pairHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 4,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: [],
        nightNumber: 1,
        tutorialGuidance: doneGuide,
      });
      expect(ribbon.classList.contains('is-build-ready')).toBe(true);
      expect(ribbon.classList.contains('is-tutorial-done')).toBe(false);
      expect(ribbon.allText()).toContain('首夜推荐');
      expect(ribbon.allText()).toContain('选中「对子」');
      expect(root.findAll((el) => el.classList.contains('is-build-rec'))).toHaveLength(2);

      // B. completed=true + 8/8 满手无成牌（点数 1,2,4,5,6,8,9,10 且四元素各 2 张）：让位给「满手将燃尽」警告
      const fullUnmatchedHand: readonly Card[] = [
        mk('n1_f1', 'ember', 1),
        mk('n1_f2', 'frost', 2),
        mk('n1_f3', 'thunder', 4),
        mk('n1_f4', 'shadow', 5),
        mk('n1_f5', 'ember', 6),
        mk('n1_f6', 'frost', 8),
        mk('n1_f7', 'thunder', 9),
        mk('n1_f8', 'shadow', 10),
      ];
      handUI.update({
        hand: fullUnmatchedHand,
        handLimit: 8,
        drawPileCount: 12,
        discardPileCount: 2,
        drawProgress: 0.7,
        castCooldownRemaining: 0,
        wicks: [],
        nightNumber: 1,
        tutorialGuidance: doneGuide,
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(true);
      expect(ribbon.classList.contains('is-tutorial-done')).toBe(false);
      expect(ribbon.allText()).toContain('满手将燃尽');

      // 最旧牌带墨封时同样准确显示「满手墨爆」
      const fullInkHand: readonly Card[] = [
        mk('n1_f1_ink', 'ember', 1, 'ink_seal'),
        ...fullUnmatchedHand.slice(1),
      ];
      handUI.update({
        hand: fullInkHand,
        handLimit: 8,
        drawPileCount: 12,
        discardPileCount: 2,
        drawProgress: 0.8,
        castCooldownRemaining: 0,
        wicks: [],
        nightNumber: 1,
        tutorialGuidance: doneGuide,
      });
      expect(ribbon.classList.contains('is-burnout-warn')).toBe(true);
      expect(ribbon.allText()).toContain('满手墨爆');

      // C. completed=true + 未满手且无成牌：温和保留「初夜牌型已掌握」收尾提示
      const idleHighCards: readonly Card[] = [
        mk('n1_i1', 'ember', 2),
        mk('n1_i2', 'frost', 5),
        mk('n1_i3', 'thunder', 9),
      ];
      handUI.update({
        hand: idleHighCards,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 4,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [],
        nightNumber: 1,
        tutorialGuidance: doneGuide,
      });
      expect(ribbon.classList.contains('is-tutorial-coach')).toBe(true);
      expect(ribbon.classList.contains('is-tutorial-done')).toBe(true);
      expect(ribbon.allText()).toContain('初夜牌型已掌握');

      // D. 教学进行中 (completed=false)：仍优先占领提示条，绝不提前露出首夜推荐或燃尽条干扰首夜教学
      const activeGuide = computeNight1TutorialGuidance(pairHand, {
        pairCast: false,
        straightCast: false,
      });
      expect(activeGuide.completed).toBe(false);
      handUI.update({
        hand: pairHand,
        handLimit: 8,
        drawPileCount: 20,
        discardPileCount: 0,
        drawProgress: 0.3,
        castCooldownRemaining: 0,
        wicks: [],
        nightNumber: 1,
        tutorialGuidance: activeGuide,
      });
      expect(ribbon.classList.contains('is-tutorial-coach')).toBe(true);
      expect(ribbon.classList.contains('is-build-ready')).toBe(false);
    } finally {
      handUI.destroy();
    }
  });
});
