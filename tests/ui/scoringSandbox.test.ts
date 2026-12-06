import { describe, expect, it } from 'vitest';
import {
  DUAL_SECT_SHOP_CONFIG,
  DUAL_SECT_WICKS,
  ELEMENT_META,
  EXCLUSIVE_WICKS,
  HAND_BASE_STATS,
  SECTS,
  WICKS_BY_ID,
} from '../../src/data';
import { collectHandEvalOptions, evaluateHand } from '../../src/sim/cards/handEvaluator';
import { scoreHand } from '../../src/sim/cards/scoring';
import {
  DEFAULT_FORMATION_CONFIG,
  INK_SEA_LORD_MAX_HP,
  INK_SEA_LORD_NIGHT,
  INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_NAME_ZH,
  PAPER_JUDGE_NIGHT,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  THOUSAND_LANTERNS_MAX_HP,
  THOUSAND_LANTERNS_NAME_ZH,
  THOUSAND_LANTERNS_NIGHT,
  THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
  computeFormationDetonateDamageMult,
} from '../../src/sim/combat';
import { MAX_WICK_SLOTS, type Card, type Rng, type WickState } from '../../src/sim/contracts';
import {
  SANDBOX_PRESETS,
  SANDBOX_SPELL_SCORE_DAMAGE_SCALE,
  ScoringSandbox,
  buildCanonicalSandboxHand,
  buildCanonicalSandboxSamples,
  computeSandboxBuildMatrix,
  computeSandboxCombatPreview,
  countTriggeredWicks,
  evaluateSandboxHandSnapshot,
  resolveSandboxBuildElements,
  type SandboxEvalContext,
  type SandboxPreset,
} from '../../src/ui/ScoringSandbox';
import { analyzeWickOrderOptimization } from '../../src/ui/shopViewModel';
import { UI_STYLE_ELEMENT_ID } from '../../src/ui/styles';

function createDetRng(): Rng {
  let s = 0x2468ace1;
  const next = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    nextInt: (min, max) => min + Math.floor(next() * (max - min + 1)),
    nextFloat: (min, max) => min + next() * (max - min),
    chance: (p) => next() < p,
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
    shuffle: <T>(items: T[]) => items,
    getState: () => s,
    setState: (n) => {
      s = n | 0;
    },
  };
}

class MockSbEl {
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
  checked = false;
  selected = false;
  min = '';
  max = '';
  offsetWidth = 80;
  dataset: Record<string, string> = {};
  children: MockSbEl[] = [];
  parent: MockSbEl | null = null;
  ownerDocument: MockSbDoc;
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

  constructor(doc: MockSbDoc, tag: string) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this._cls;
  }

  set className(v: string) {
    this._cls = v;
  }

  get firstChild(): MockSbEl | null {
    return this.children[0] ?? null;
  }

  get lastChild(): MockSbEl | null {
    return this.children[this.children.length - 1] ?? null;
  }

  appendChild(child: MockSbEl): MockSbEl {
    if (child.parent) {
      child.parent.children = child.parent.children.filter((c) => c !== child);
    }
    child.parent = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: (MockSbEl | string)[]): void {
    for (const n of nodes) {
      if (typeof n !== 'string') this.appendChild(n);
    }
  }

  replaceChildren(...nodes: (MockSbEl | string)[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  remove(): void {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }
  }

  addEventListener(type: string, fn: (ev?: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }

  dispatch(type: string, ev?: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(ev);
    }
  }

  click(): void {
    if (this.disabled) return;
    this.dispatch('click');
  }

  getBoundingClientRect(): DOMRect {
    return {
      left: 0,
      top: 0,
      right: 120,
      bottom: 40,
      width: 120,
      height: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  }

  collectAll(predicate: (el: MockSbEl) => boolean): MockSbEl[] {
    const out: MockSbEl[] = [];
    const walk = (node: MockSbEl) => {
      if (predicate(node)) out.push(node);
      for (const c of node.children) walk(c);
    };
    walk(this);
    return out;
  }

  collectText(): string {
    const parts: string[] = [];
    const walk = (node: MockSbEl) => {
      if (node.textContent) parts.push(node.textContent);
      for (const c of node.children) walk(c);
    };
    walk(this);
    return parts.join(' ');
  }
}

class MockSbDoc {
  head: MockSbEl;
  body: MockSbEl;
  activeElement: MockSbEl | null = null;
  defaultView: {
    addEventListener: (type: string, fn: (ev?: unknown) => void) => void;
    removeEventListener: (type: string, fn: (ev?: unknown) => void) => void;
  };
  winListeners = new Map<string, ((ev?: unknown) => void)[]>();

  constructor() {
    this.head = new MockSbEl(this, 'head');
    this.body = new MockSbEl(this, 'body');
    this.defaultView = {
      addEventListener: (type, fn) => {
        const arr = this.winListeners.get(type) ?? [];
        arr.push(fn);
        this.winListeners.set(type, arr);
      },
      removeEventListener: (type, fn) => {
        const arr = this.winListeners.get(type) ?? [];
        this.winListeners.set(
          type,
          arr.filter((f) => f !== fn),
        );
      },
    };
  }

  createElement(tag: string): MockSbEl {
    return new MockSbEl(this, tag);
  }

  getElementById(id: string): MockSbEl | null {
    const walk = (node: MockSbEl): MockSbEl | null => {
      if (node.id === id) return node;
      for (const c of node.children) {
        const found = walk(c);
        if (found) return found;
      }
      return null;
    };
    return walk(this.head) ?? walk(this.body);
  }
}

describe('ScoringSandbox · Formation Master & Boss 35% Cap Upgrade', () => {
  it('computeSandboxCombatPreview aligns 1:1 with CombatSim 0.55 scale, formation detonation echo, high-card stake preservation, and N7/N14/N20 Boss 35% cap', () => {
    const flushCards: Card[] = [
      { id: 'c1', element: 'frost', rank: 2, seal: 'none' },
      { id: 'c2', element: 'frost', rank: 4, seal: 'gold_wax' },
      { id: 'c3', element: 'frost', rank: 6, seal: 'cinnabar' },
      { id: 'c4', element: 'frost', rank: 8, seal: 'none' },
      { id: 'c5', element: 'frost', rank: 10, seal: 'glaze' },
    ];
    const formationWicks: WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
      { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
      { id: 'wick_bagua_lantern', sect: 'misc', stacks: 4 },
    ];

    const evalFlush = evaluateHand(flushCards);
    const spellCoeff = ELEMENT_META[evalFlush.primaryElement].spellMultiplier;
    const res3 = scoreHand(evalFlush, {
      handLevels: { [evalFlush.handType]: 3 },
      handStatsTable: HAND_BASE_STATS,
      wicks: formationWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      nightNumber: THOUSAND_LANTERNS_NIGHT,
      isBossNight: true,
      spellCoefficient: spellCoeff,
      rng: createDetRng(),
    });

    const p14 = computeSandboxCombatPreview(res3, {
      walkerId: 'formation_master',
      nightNumber: THOUSAND_LANTERNS_NIGHT,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      spellCoefficient: spellCoeff,
    });

    const expectedSingle = Math.round(res3.finalScore * SANDBOX_SPELL_SCORE_DAMAGE_SCALE * spellCoeff);
    const expectedBonusMult = res3.spellModifiers.formationDetonateBonusMult ?? 0;
    expect(expectedBonusMult).toBeCloseTo(0.18, 4);
    const expectedDetMult = computeFormationDetonateDamageMult(
      3,
      expectedBonusMult,
      DEFAULT_FORMATION_CONFIG,
    );
    expect(expectedDetMult).toBeCloseTo(0.9, 4);
    const expectedEcho = Math.round(
      res3.finalScore * SANDBOX_SPELL_SCORE_DAMAGE_SCALE * spellCoeff * expectedDetMult,
    );

    expect(p14.singleTriggerDamage).toBe(expectedSingle);
    expect(p14.mainCastTotalDamage).toBe(expectedSingle * (1 + res3.extraCasts));
    expect(p14.formation).not.toBeNull();
    expect(p14.formation!.willDetonate).toBe(true);
    expect(p14.formation!.baseDetonateMult).toBeCloseTo(0.72, 4);
    expect(p14.formation!.bonusDetonateMult).toBeCloseTo(0.18, 4);
    expect(p14.formation!.totalDetonateMult).toBeCloseTo(0.9, 4);
    expect(p14.formation!.echoDamage).toBe(expectedEcho);
    expect(p14.formation!.keepNodesOnDetonate).toBe(1);
    expect(p14.totalBurstDamage).toBe(p14.mainCastTotalDamage + expectedEcho);

    // Night 14 Boss 35% cap
    expect(p14.bossCap).not.toBeNull();
    expect(p14.bossCap!.singleCastCap).toBe(
      Math.floor(THOUSAND_LANTERNS_MAX_HP * THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC),
    );
    expect(p14.bossCap!.singleCastCap).toBe(28000);

    // Night 7 Boss 35% cap (should trigger cap on strong Lv3 3-node flush!)
    const p7 = computeSandboxCombatPreview(res3, {
      walkerId: 'formation_master',
      nightNumber: PAPER_JUDGE_NIGHT,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      spellCoefficient: spellCoeff,
    });
    expect(p7.bossCap!.singleCastCap).toBe(
      Math.floor(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC),
    );
    expect(p7.bossCap!.singleCastCap).toBe(4725);
    expect(p7.bossCap!.capped).toBe(p7.totalBurstDamage > 4725);
    expect(p7.bossCap!.effectiveBurstDamage).toBe(Math.min(p7.totalBurstDamage, 4725));

    // Night 20 Boss 35% cap & non-boss night returns null
    const p20 = computeSandboxCombatPreview(res3, {
      walkerId: 'formation_master',
      nightNumber: INK_SEA_LORD_NIGHT,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      spellCoefficient: spellCoeff,
    });
    expect(p20.bossCap!.singleCastCap).toBe(
      Math.floor(INK_SEA_LORD_MAX_HP * INK_SEA_LORD_SINGLE_HIT_CAP_FRAC),
    );
    expect(p20.bossCap!.singleCastCap).toBe(315000);

    const pNormal = computeSandboxCombatPreview(res3, {
      walkerId: 'formation_master',
      nightNumber: 5,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      spellCoefficient: spellCoeff,
    });
    expect(pNormal.bossCap).toBeNull();

    // High card preserves stakes (willDetonate === false, echoDamage === 0, keepNodesOnDetonate === 0)
    const highCardEval = evaluateHand([{ id: 'hc1', element: 'frost', rank: 9, seal: 'none' }]);
    const highCardRes = scoreHand(highCardEval, {
      handStatsTable: HAND_BASE_STATS,
      wicks: formationWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      rng: createDetRng(),
    });
    const pHighCard = computeSandboxCombatPreview(highCardRes, {
      walkerId: 'formation_master',
      nightNumber: 7,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
    });
    expect(pHighCard.formation!.willDetonate).toBe(false);
    expect(pHighCard.formation!.bonusDetonateMult).toBe(0);
    expect(pHighCard.formation!.echoDamage).toBe(0);
    expect(pHighCard.formation!.keepNodesOnDetonate).toBe(0);

    // extraCasts > 0 (e.g. 双响连放) multiplies main cast triggers but NEVER multiplies formation echoDamage
    const retriggerRes = { ...res3, extraCasts: 2, retriggerCount: 2 };
    const pRetrigger = computeSandboxCombatPreview(retriggerRes, {
      walkerId: 'formation_master',
      nightNumber: THOUSAND_LANTERNS_NIGHT,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
      spellCoefficient: spellCoeff,
    });
    expect(pRetrigger.triggers).toBe(3);
    expect(pRetrigger.mainCastTotalDamage).toBe(expectedSingle * 3);
    expect(pRetrigger.formation!.echoDamage).toBe(expectedEcho);
    expect(pRetrigger.totalBurstDamage).toBe(expectedSingle * 3 + expectedEcho);

    // Non-formation walker has formation === null
    const pOther = computeSandboxCombatPreview(res3, {
      walkerId: 'lantern_bearer',
      nightNumber: 7,
      activeFormationNodes: 3,
      enemiesInsideFormation: 6,
    });
    expect(pOther.formation).toBeNull();
  });

  it('mounts Formation Master preset, triggers all 3 exclusive wicks dynamically, renders exclusive tab without legacy M1/English leaks, and cleans up on destroy', () => {
    const doc = new MockSbDoc();
    const root = new MockSbEl(doc, 'div');
    const sandbox = new ScoringSandbox();
    sandbox.mount(root as unknown as HTMLElement);

    try {
      // 1. Default preset is non-formation walker -> formation context inputs disabled & zero M1/ScoreBreakdown jargon
      const initialText = root.collectText();
      expect(initialText).not.toContain('M1');
      expect(initialText).not.toContain('ScoreBreakdown');
      expect(initialText).toContain(`双门并蒂 (${DUAL_SECT_WICKS.length})`);
      expect(initialText).toContain(`行者专属 (${EXCLUSIVE_WICKS.length})`);

      const initialNodesInput = root.collectAll(
        (el) => el.dataset.ctxField === 'activeFormationNodes',
      )[0]!;
      expect(initialNodesInput.disabled).toBe(true);

      // 2. Click Preset #5 「阵图师 · 三才引阵」
      const presetBtn = root.collectAll((el) => el.dataset.presetIndex === '4')[0]!;
      expect(presetBtn.textContent).toBe('阵图师 · 三才引阵');
      presetBtn.click();

      const res3 = sandbox.getLastResult()!;
      const preview3 = sandbox.getLastCombatPreview()!;
      expect(res3.steps.some((s) => s.sourceId === 'wick_array_stake')).toBe(true);
      expect(res3.steps.some((s) => s.sourceId === 'wick_trigram_core')).toBe(true);
      expect(res3.steps.some((s) => s.sourceId === 'wick_bagua_lantern')).toBe(true);
      expect(preview3.formation?.willDetonate).toBe(true);
      expect(preview3.formation?.keepNodesOnDetonate).toBe(1);
      expect(preview3.bossCap?.bossName).toBe(THOUSAND_LANTERNS_NAME_ZH);

      const summaryText = root
        .collectAll((el) => el.classList.contains('iw-sb-summary'))[0]!
        .collectText();
      expect(summaryText).toContain('墨阵引爆（3 桩 ×0.9，含阵芯 +0.18×）');
      expect(summaryText).toContain('爆后留 1 桩');
      expect(summaryText).toContain(
        `第 ${THOUSAND_LANTERNS_NIGHT} 夜「${THOUSAND_LANTERNS_NAME_ZH}」单发 35% 上限：28,000`,
      );
      expect(PAPER_JUDGE_NAME_ZH).toBe('纸面判官');

      // 3. Lower enemiesInsideFormation from 6 -> 0 lowers finalScore immediately without losing inputs
      const enemiesInput = root.collectAll(
        (el) => el.dataset.ctxField === 'enemiesInsideFormation',
      )[0]!;
      expect(enemiesInput.disabled).toBe(false);
      enemiesInput.value = '0';
      enemiesInput.dispatch('input');
      const res0Enemies = sandbox.getLastResult()!;
      expect(res0Enemies.finalScore).toBeLessThan(res3.finalScore);

      // 4. Lower activeFormationNodes from 3 -> 0 disables array_stake & trigram_core detonation echo
      const nodesInput = root.collectAll(
        (el) => el.dataset.ctxField === 'activeFormationNodes',
      )[0]!;
      nodesInput.value = '0';
      nodesInput.dispatch('input');
      const res0Nodes = sandbox.getLastResult()!;
      const preview0Nodes = sandbox.getLastCombatPreview()!;
      expect(res0Nodes.steps.some((s) => s.sourceId === 'wick_array_stake')).toBe(false);
      expect(res0Nodes.steps.some((s) => s.sourceId === 'wick_trigram_core')).toBe(false);
      expect(preview0Nodes.formation?.willDetonate).toBe(false);
      expect(preview0Nodes.formation?.echoDamage).toBe(0);

      // 5. Switch catalog tab to 「行者专属 (3)」 and verify all 3 exclusive wicks & walker tag
      const exclusiveTabBtn = root.collectAll((el) => el.dataset.catalogTab === 'exclusive')[0]!;
      exclusiveTabBtn.click();
      const catalogItems = root.collectAll((el) => el.classList.contains('iw-sb-wick-item'));
      expect(catalogItems).toHaveLength(EXCLUSIVE_WICKS.length);
      expect(catalogItems.map((el) => el.dataset.wickId)).toEqual(
        EXCLUSIVE_WICKS.map((w) => w.id),
      );
      expect(catalogItems.every((el) => el.collectText().includes('阵图师专属'))).toBe(true);

      // Switching sect filter to ember on exclusive tab shows polite empty state instead of blank grid
      const emberFilterBtn = root.collectAll((el) => el.dataset.sectFilter === 'ember')[0]!;
      emberFilterBtn.click();
      const emptyBox = root.collectAll((el) => el.classList.contains('iw-sb-catalog-empty'));
      expect(emptyBox).toHaveLength(1);

      // Switching walker to non-formation while keeping exclusive wicks disables formation inputs & shows formation-hint
      const walkerSelect = root.collectAll((el) => el.dataset.ctxField === 'walkerId')[0]!;
      walkerSelect.value = 'lantern_bearer';
      walkerSelect.dispatch('change');
      expect(nodesInput.disabled).toBe(true);
      expect(enemiesInput.disabled).toBe(true);
      const hintNodes = root.collectAll((el) => el.dataset.summaryPart === 'formation-hint');
      expect(hintNodes).toHaveLength(1);
      expect(hintNodes[0]!.textContent).toContain('实局仅阵图师可获');

      // 6. Zero dynamic .innerHTML across sandbox subtree (only WickBarUI's static <svg> glyph spans allowed)
      const nonEmptyHtmlNodes = root.collectAll((n) => n.innerHTML !== '');
      expect(nonEmptyHtmlNodes.every((n) => n.innerHTML.trim().startsWith('<svg'))).toBe(true);
    } finally {
      sandbox.destroy();
    }

    // Keydown listener cleanly detached on destroy
    expect(doc.winListeners.get('keydown') ?? []).toHaveLength(0);
    expect(root.children).toHaveLength(0);
  });
});

function buildCtxFromPreset(preset: SandboxPreset): SandboxEvalContext {
  return {
    wicks: preset.wicks,
    walkerId: preset.walkerId ?? 'lantern_bearer',
    handLevel: preset.handLevel ?? 1,
    heldFrostCount: preset.heldFrostCount ?? 1,
    inkDrops: preset.inkDrops ?? 100,
    thunderChains: preset.thunderChains ?? 3,
    burnedThisNight: preset.burnedThisNight ?? 0,
    dashesRecently: preset.dashesRecently ?? 0,
    missingHpPct: preset.missingHpPct ?? 0,
    activeFormationNodes: preset.activeFormationNodes ?? 0,
    enemiesInsideFormation: preset.enemiesInsideFormation ?? 0,
    nightNumber: preset.night ?? 5,
    referenceCards: preset.cards,
  };
}

describe('ScoringSandbox · 7 Archetype Presets & 6-Hand Build Synergy Matrix', () => {
  it('validates all 7 SANDBOX_PRESETS integrity and verifies all 5 core archetype presets crush their mindless mash baseline (>= 3.0x)', () => {
    expect(SANDBOX_PRESETS).toHaveLength(7);
    expect(SANDBOX_PRESETS[0]!.walkerId).toBeUndefined();
    expect(SANDBOX_PRESETS[4]!.label).toBe('阵图师 · 三才引阵');
    expect(SANDBOX_PRESETS[4]!.walkerId).toBe('formation_master');

    const presetIds = new Set<string>();
    for (const preset of SANDBOX_PRESETS) {
      expect(preset.id.length).toBeGreaterThan(0);
      expect(presetIds.has(preset.id)).toBe(false);
      presetIds.add(preset.id);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.archetypeTag.length).toBeGreaterThan(0);
      expect(preset.cards.length).toBeGreaterThanOrEqual(1);
      expect(preset.cards.length).toBeLessThanOrEqual(5);
      expect(preset.wicks.length).toBeLessThanOrEqual(MAX_WICK_SLOTS);

      const seenWicks = new Set<string>();
      let dualCount = 0;
      for (const w of preset.wicks) {
        const def = WICKS_BY_ID[w.id];
        expect(def).toBeDefined();
        expect(seenWicks.has(w.id)).toBe(false);
        seenWicks.add(w.id);
        if ((w.secondarySect ?? def?.secondarySect) !== undefined) {
          dualCount += 1;
        }
      }
      expect(dualCount).toBeLessThanOrEqual(DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks);
    }

    // Five core archetype presets must all beat their own mindless mash baseline by >= 3.0x
    // and every tier must carry real 5-sample min/max/mean/variance/stdDev statistics
    const coreArchetypeLabels = [
      '蒸汽爆 · 并蒂',
      '雷链顺子',
      '阵图师 · 三才引阵',
      '影针葫芦 · 重牌',
      '断桥雪 · 同花',
    ];
    for (const label of coreArchetypeLabels) {
      const preset = SANDBOX_PRESETS.find((p) => p.label === label)!;
      expect(preset).toBeDefined();
      const ctx = buildCtxFromPreset(preset);
      const snap = evaluateSandboxHandSnapshot(preset.cards, ctx);
      const matrix = computeSandboxBuildMatrix(preset.cards, snap, ctx);
      expect(matrix.currentVsMash.ratioVsMash).toBeGreaterThanOrEqual(3.0);
      expect(matrix.currentVsMash.damageGain).toBeGreaterThan(0);

      for (const entry of matrix.entries) {
        expect(entry.sampleCount).toBe(5);
        expect(entry.sampleHands).toHaveLength(5);
        expect(entry.sampleScores).toHaveLength(5);
        expect(entry.sampleBursts).toHaveLength(5);

        expect(entry.minScore).toBeLessThanOrEqual(entry.meanScore);
        expect(entry.meanScore).toBeLessThanOrEqual(entry.maxScore);
        expect(entry.minBurst).toBeLessThanOrEqual(entry.meanBurst);
        expect(entry.meanBurst).toBeLessThanOrEqual(entry.maxBurst);

        // Real non-zero draw variance across 5 deterministic hands
        expect(entry.maxScore).toBeGreaterThan(entry.minScore);
        expect(entry.scoreVariance).toBeGreaterThan(0);

        // Exact population variance & stdDev identity
        const expectedMean =
          entry.sampleScores.reduce((acc, s) => acc + s, 0) / entry.sampleScores.length;
        const expectedVariance =
          entry.sampleScores.reduce((acc, s) => acc + (s - expectedMean) ** 2, 0) /
          entry.sampleScores.length;
        expect(entry.meanScore).toBeCloseTo(expectedMean, 8);
        expect(entry.scoreVariance).toBeCloseTo(expectedVariance, 8);
        expect(entry.scoreStdDev).toBe(Math.sqrt(entry.scoreVariance));
        expect(entry.burstStdDev).toBe(Math.sqrt(entry.burstVariance));
      }
    }
  });

  it('pushes different builds toward different optimal hand types in computeSandboxBuildMatrix', () => {
    const getMatrix = (presetIdx: number) => {
      const preset = SANDBOX_PRESETS[presetIdx]!;
      const ctx = buildCtxFromPreset(preset);
      const snap = evaluateSandboxHandSnapshot(preset.cards, ctx);
      return computeSandboxBuildMatrix(preset.cards, snap, ctx);
    };

    // Preset 6 (断桥雪 · 同花) -> flush is best & crushes mash >= 5x; single-element straight must NOT force fusion
    const frostMatrix = getMatrix(6);
    const frostFlush = frostMatrix.entries.find((e) => e.id === 'flush')!;
    const frostStraight = frostMatrix.entries.find((e) => e.id === 'straight')!;
    expect(frostMatrix.elements.hasMultiElementWicks).toBe(false);
    expect(frostStraight.hasFusion).toBe(false);
    expect(frostFlush.isBest).toBe(true);
    expect(frostMatrix.bestEntry.id).toBe('flush');
    expect(frostFlush.ratioVsMash).toBeGreaterThanOrEqual(5);

    // Preset 3 (雷链顺子) -> straight is best & crushes mash >= 5x; dual-sect straight triggers fusion
    const thunderMatrix = getMatrix(3);
    const thunderStraight = thunderMatrix.entries.find((e) => e.id === 'straight')!;
    expect(thunderMatrix.elements.hasMultiElementWicks).toBe(true);
    expect(thunderStraight.isBest).toBe(true);
    expect(thunderMatrix.bestEntry.id).toBe('straight');
    expect(thunderStraight.ratioVsMash).toBeGreaterThanOrEqual(5);
    expect(thunderStraight.hasFusion).toBe(true);

    // Preset 5 (影针葫芦 · 重牌) -> full_house is best & crushes mash >= 8x; single-element straight must NOT force fusion
    const shadowMatrix = getMatrix(5);
    const shadowFullHouse = shadowMatrix.entries.find((e) => e.id === 'full_house')!;
    const shadowStraight = shadowMatrix.entries.find((e) => e.id === 'straight')!;
    expect(shadowMatrix.elements.hasMultiElementWicks).toBe(false);
    expect(shadowStraight.hasFusion).toBe(false);
    expect(shadowFullHouse.isBest).toBe(true);
    expect(shadowMatrix.bestEntry.id).toBe('full_house');
    expect(shadowFullHouse.ratioVsMash).toBeGreaterThanOrEqual(8);

    // Preset 1 (蒸汽爆 · 并蒂) -> fusion_two_pair beats mash (>= 4x) and un-fused pair (> 2x); dual-sect straight triggers fusion
    const steamMatrix = getMatrix(1);
    const steamFusion = steamMatrix.entries.find((e) => e.id === 'fusion_two_pair')!;
    const steamPair = steamMatrix.entries.find((e) => e.id === 'pair')!;
    const steamStraight = steamMatrix.entries.find((e) => e.id === 'straight')!;
    expect(steamMatrix.elements.primary).toBe('ember');
    expect(steamMatrix.elements.secondary).toBe('frost');
    expect(steamMatrix.elements.hasMultiElementWicks).toBe(true);
    expect(steamStraight.hasFusion).toBe(true);
    expect(steamFusion.hasFusion).toBe(true);
    expect(steamFusion.ratioVsMash).toBeGreaterThanOrEqual(4);
    expect(steamFusion.meanBurst / steamPair.meanBurst).toBeGreaterThan(2);

    // Preset 4 (阵图师 · 三才引阵) -> flush detonates 3 nodes and crushes mash (which preserves stakes)
    const formationMatrix = getMatrix(4);
    const formationFlush = formationMatrix.entries.find((e) => e.id === 'flush')!;
    const formationMash = formationMatrix.entries.find((e) => e.id === 'mash')!;
    expect(formationFlush.snapshot.preview.formation?.willDetonate).toBe(true);
    expect(formationFlush.snapshot.preview.formation?.activeNodes).toBe(3);
    expect(formationFlush.snapshot.preview.formation?.keepNodesOnDetonate).toBe(1);
    expect(formationMash.snapshot.preview.formation?.willDetonate).toBe(false);
    expect(formationMash.snapshot.preview.formation?.echoDamage).toBe(0);
    expect(formationFlush.ratioVsMash).toBeGreaterThanOrEqual(5);

    // Distinct best hand types across the archetype builds
    const distinctBestHands = new Set([
      frostMatrix.bestEntry.id,
      thunderMatrix.bestEntry.id,
      shadowMatrix.bestEntry.id,
    ]);
    expect(distinctBestHands.size).toBe(3);

    // resolveSandboxBuildElements fallback when 0 elemental wicks equipped
    const miscFallback = resolveSandboxBuildElements(
      [{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }],
      [
        { id: 'r1', element: 'shadow', rank: 5, seal: 'none' },
        { id: 'r2', element: 'shadow', rank: 6, seal: 'none' },
      ],
    );
    expect(miscFallback.primary).toBe('shadow');
    expect(miscFallback.secondary).not.toBe('shadow');
    expect(miscFallback.nonPrimary).not.toBe('shadow');
    expect(miscFallback.nonPrimary).not.toBe(miscFallback.secondary);
  });

  it('guarantees canonical 6-hand type immunity and zero mash fusion even under all rule-changer wicks combined', () => {
    const allRuleChangers: readonly WickState[] = [
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
    ];
    const ctx: SandboxEvalContext = {
      wicks: allRuleChangers,
      walkerId: 'lantern_bearer',
      handLevel: 2,
      heldFrostCount: 1,
      inkDrops: 100,
      thunderChains: 4,
      burnedThisNight: 0,
      dashesRecently: 2,
      missingHpPct: 0,
      activeFormationNodes: 0,
      enemiesInsideFormation: 0,
      nightNumber: 10,
    };

    const elements = resolveSandboxBuildElements(allRuleChangers);
    const seedCards = buildCanonicalSandboxHand('straight', elements);
    const seedSnap = evaluateSandboxHandSnapshot(seedCards, ctx);
    const matrix = computeSandboxBuildMatrix(seedCards, seedSnap, ctx);

    const expectedTypes = [
      'high_card',
      'pair',
      'two_pair',
      'straight',
      'flush',
      'full_house',
    ] as const;
    expect(matrix.entries.map((e) => e.handType)).toEqual(expectedTypes);
    expect(matrix.mashEntry.handType).toBe('high_card');
    expect(matrix.mashEntry.hasFusion).toBe(false);
    expect(matrix.mashEntry.snapshot.result.fusionType).toBeNull();

    // Verify ALL 6 tiers x 5 samples = 30 hands stay 100% immune under all rule-changer wicks combined
    // (both multi-element and single-element straight branches)
    const evalOpts = collectHandEvalOptions(allRuleChangers, WICKS_BY_ID);
    const verifyAll30 = (els: ReturnType<typeof resolveSandboxBuildElements>, expectStraightFusion: boolean) => {
      let totalVerifiedHands = 0;
      matrix.entries.forEach((entry, tierIdx) => {
        const sampleSet = buildCanonicalSandboxSamples(entry.id, els);
        expect(sampleSet.samples).toHaveLength(5);
        for (const sampleCards of sampleSet.samples) {
          totalVerifiedHands += 1;
          expect(sampleCards.every((c) => c.seal === 'none')).toBe(true);
          const ev = evaluateHand(sampleCards, evalOpts);
          expect(ev.handType).toBe(expectedTypes[tierIdx]);
          if (entry.id === 'mash') {
            expect(ev.fusionType).toBeNull();
          }
          if (entry.id === 'fusion_two_pair') {
            expect(ev.fusionType).not.toBeNull();
          }
          if (entry.id === 'straight') {
            expect(ev.fusionType !== null).toBe(expectStraightFusion);
          }
        }
      });
      expect(totalVerifiedHands).toBe(30);
    };

    verifyAll30(elements, true);
    verifyAll30({ ...elements, hasMultiElementWicks: false }, false);
  });

  it('supports DOM quick-compare mash toggle, matrix row试打, card restore, zero English enum leaks, and clean CSS', () => {
    const doc = new MockSbDoc();
    const root = new MockSbEl(doc, 'div');
    const sandbox = new ScoringSandbox();
    sandbox.mount(root as unknown as HTMLElement);

    try {
      // 1. Click Preset 5 (影针葫芦 · 重牌)
      const preset5Btn = root.collectAll((el) => el.dataset.presetIndex === '5')[0]!;
      expect(preset5Btn.textContent).toBe('影针葫芦 · 重牌');
      expect(preset5Btn.dataset.presetId).toBe('shadow_full_house');
      preset5Btn.click();
      expect(
        root
          .collectAll((el) => el.dataset.presetIndex === '5')[0]!
          .classList.contains('is-active'),
      ).toBe(true);

      const preset5Score = sandbox.getLastResult()!.finalScore;
      const preset5Matrix = sandbox.getLastBuildMatrix()!;
      expect(preset5Score).toBeGreaterThan(preset5Matrix.mashEntry.maxScore);
      expect(preset5Matrix.bestEntry.id).toBe('full_house');

      const compareCard = root.collectAll((el) => el.classList.contains('iw-sb-compare-card'))[0]!;
      expect(compareCard.dataset.compareTone).toBe('strong');
      expect(compareCard.classList.contains('is-strong')).toBe(true);
      const compareRatioText = compareCard
        .collectAll((el) => el.classList.contains('iw-sb-compare-ratio'))[0]!
        .textContent;
      expect(compareRatioText).toContain('当前 ÷ 乱按均 ');
      expect(compareRatioText).not.toMatch(/×[\d,.]+\s*倍/);

      const matrixHintText = root
        .collectAll((el) => el.classList.contains('iw-sb-matrix-hint'))[0]!
        .textContent;
      expect(matrixHintText).toBe('条=实战均伤 · 下行=单发分与波动方差');

      const matrixRows = root.collectAll((el) => el.classList.contains('iw-sb-matrix-row'));
      expect(matrixRows).toHaveLength(6);
      const bestRows5 = matrixRows.filter((r) => r.dataset.isBest === 'true');
      expect(bestRows5).toHaveLength(1);
      expect(bestRows5[0]!.dataset.matrixHand).toBe('full_house');

      // Single-element Preset 5 straight row must NOT show spurious 「融」 badge
      const preset5StraightRow = matrixRows.find((r) => r.dataset.matrixHand === 'straight')!;
      expect(
        preset5StraightRow.collectAll((el) => el.classList.contains('is-fusion')),
      ).toHaveLength(0);

      // Every matrix row renders 伤均, 单发分 min–max, 波动±, 方差 (ZERO raw Greek σ±), stem + range + mean bars, and complete datasets
      for (const row of matrixRows) {
        const rowText = row.collectText();
        expect(rowText).toContain('伤均');
        expect(rowText).toMatch(/单发分\s+[\d,]+–[\d,]+/);
        expect(rowText).toContain('波动±');
        expect(rowText).not.toContain('σ±');
        expect(rowText).toContain('方差');
        expect(row.dataset.scoreMin).toBeTruthy();
        expect(row.dataset.scoreMax).toBeTruthy();
        expect(row.dataset.scoreVariance).toBeTruthy();
        expect(row.dataset.scoreStdDev).toBeTruthy();
        expect(Number(row.dataset.scoreMax)).toBeGreaterThan(Number(row.dataset.scoreMin));
        expect(Number(row.dataset.scoreVariance)).toBeGreaterThan(0);
        expect(row.title).toContain('实战均伤');
        expect(row.title).toContain('单发得分（5手样本）');
        expect(row.title).toContain('方差');
        expect(row.collectAll((el) => el.classList.contains('iw-sb-matrix-bar-stem'))).toHaveLength(1);
        expect(row.collectAll((el) => el.classList.contains('iw-sb-matrix-bar-range'))).toHaveLength(1);
        expect(row.collectAll((el) => el.classList.contains('iw-sb-matrix-bar-mean'))).toHaveLength(1);
      }

      // 2. Click Preset 6 (断桥雪 · 同花) -> flush is best
      const preset6Btn = root.collectAll((el) => el.dataset.presetIndex === '6')[0]!;
      expect(preset6Btn.textContent).toBe('断桥雪 · 同花');
      expect(preset6Btn.dataset.presetId).toBe('frost_flush');
      preset6Btn.click();

      const preset6Score = sandbox.getLastResult()!.finalScore;
      const preset6CardCount = root.collectAll((el) =>
        el.classList.contains('iw-sb-card-editor'),
      ).length;
      expect(preset6CardCount).toBe(5);
      expect(compareCard.dataset.compareTone).toBe('strong');
      const bestRows6 = root
        .collectAll((el) => el.classList.contains('iw-sb-matrix-row'))
        .filter((r) => r.dataset.isBest === 'true');
      expect(bestRows6).toHaveLength(1);
      expect(bestRows6[0]!.dataset.matrixHand).toBe('flush');

      // 3. Click 「⇄ 试打乱按」 -> swaps left cards to 3-card mash, score drops sharply, tone becomes weak, button becomes restore
      const mashToggleBtn = root.collectAll((el) => el.dataset.action === 'toggle-mash')[0]!;
      expect(mashToggleBtn.textContent).toBe('⇄ 试打乱按');
      mashToggleBtn.click();

      const mashCardsCount = root.collectAll((el) =>
        el.classList.contains('iw-sb-card-editor'),
      ).length;
      expect(mashCardsCount).toBe(3);
      const mashScore = sandbox.getLastResult()!.finalScore;
      expect(sandbox.getLastResult()!.handType).toBe('high_card');
      expect(mashScore).toBeLessThan(preset6Score * 0.25);
      expect(compareCard.dataset.compareTone).toBe('weak');
      expect(compareCard.classList.contains('is-weak')).toBe(true);

      const mashRow = root.collectAll((el) => el.dataset.matrixHand === 'mash')[0]!;
      expect(mashRow.classList.contains('is-current')).toBe(true);

      const restoreBtn = root.collectAll((el) => el.dataset.action === 'restore-cards')[0]!;
      expect(restoreBtn.textContent).toBe('↺ 还原原牌');
      restoreBtn.click();

      // Restores exact original Preset 6 cards & score
      expect(sandbox.getLastResult()!.finalScore).toBe(preset6Score);
      expect(
        root.collectAll((el) => el.classList.contains('iw-sb-card-editor')),
      ).toHaveLength(5);
      expect(compareCard.dataset.compareTone).toBe('strong');
      expect(root.collectAll((el) => el.dataset.action === 'toggle-mash')).toHaveLength(1);

      // 4. Click matrix row 「连号顺子」 -> loads representative straight with exact score match, updates .is-current, restore brings back Preset 6
      const expectedStraightScore = sandbox
        .getLastBuildMatrix()!
        .entries.find((e) => e.id === 'straight')!.finalScore;
      const straightRow = root.collectAll((el) => el.dataset.matrixHand === 'straight')[0]!;
      straightRow.click();
      expect(sandbox.getLastResult()!.handType).toBe('straight');
      expect(sandbox.getLastResult()!.finalScore).toBe(expectedStraightScore);
      const straightRowAfter = root.collectAll((el) => el.dataset.matrixHand === 'straight')[0]!;
      expect(straightRowAfter.classList.contains('is-current')).toBe(true);

      const restoreAfterMatrix = root.collectAll(
        (el) => el.dataset.action === 'restore-cards',
      )[0]!;
      restoreAfterMatrix.click();
      expect(sandbox.getLastResult()!.finalScore).toBe(preset6Score);
      expect(sandbox.getLastResult()!.handType).toBe('flush');

      // 5. Manual card edit while in quick-compare clears saved restore state
      root.collectAll((el) => el.dataset.matrixHand === 'pair')[0]!.click();
      expect(root.collectAll((el) => el.dataset.action === 'restore-cards')).toHaveLength(1);
      const firstCardSelect = root.collectAll((el) =>
        el.classList.contains('iw-sb-card-editor'),
      )[0]!.children[0]!;
      firstCardSelect.value = 'ember';
      firstCardSelect.dispatch('change');
      expect(root.collectAll((el) => el.dataset.action === 'restore-cards')).toHaveLength(0);
      expect(root.collectAll((el) => el.dataset.action === 'toggle-mash')).toHaveLength(1);

      // 5b. Context input edit (handLevel / walkerId) clears preset .is-active WITHOUT rebuilding left form
      root.collectAll((el) => el.dataset.presetIndex === '6')[0]!.click();
      const preset6BtnActive = root.collectAll((el) => el.dataset.presetIndex === '6')[0]!;
      expect(preset6BtnActive.classList.contains('is-active')).toBe(true);
      const handLevelInput = root.collectAll((el) => el.dataset.ctxField === 'handLevel')[0]!;
      handLevelInput.value = '4';
      handLevelInput.dispatch('input');
      expect(preset6BtnActive.classList.contains('is-active')).toBe(false);
      // Same DOM node preserved (left form NOT rebuilt -> no focus loss)
      expect(root.collectAll((el) => el.dataset.ctxField === 'handLevel')[0]).toBe(handLevelInput);

      root.collectAll((el) => el.dataset.presetIndex === '5')[0]!.click();
      const preset5BtnActive = root.collectAll((el) => el.dataset.presetIndex === '5')[0]!;
      expect(preset5BtnActive.classList.contains('is-active')).toBe(true);
      const walkerSel = root.collectAll((el) => el.dataset.ctxField === 'walkerId')[0]!;
      walkerSel.value = 'formation_master';
      walkerSel.dispatch('change');
      expect(preset5BtnActive.classList.contains('is-active')).toBe(false);
      expect(root.collectAll((el) => el.dataset.ctxField === 'walkerId')[0]).toBe(walkerSel);

      // 5c. After clicking a matrix row (quickCompareMode), adding/removing wicks clears quickCompareMode & restores live matching
      root.collectAll((el) => el.dataset.presetIndex === '6')[0]!.click();
      root.collectAll((el) => el.dataset.matrixHand === 'straight')[0]!.click();
      expect(
        root
          .collectAll((el) => el.dataset.matrixHand === 'straight')[0]!
          .collectAll((el) => el.classList.contains('is-fusion')),
      ).toHaveLength(0);
      // Equip an ember wick (wick_remnant_ember) -> build switches to multi-element, straight row gains 「融」 & preset highlight clears
      const emberWickBtn = root.collectAll((el) => el.dataset.wickId === 'wick_remnant_ember')[0]!;
      emberWickBtn.click();
      expect(
        root
          .collectAll((el) => el.dataset.presetIndex === '6')[0]!
          .classList.contains('is-active'),
      ).toBe(false);
      const straightAfterAdd = root.collectAll((el) => el.dataset.matrixHand === 'straight')[0]!;
      expect(straightAfterAdd.classList.contains('is-current')).toBe(true);
      expect(straightAfterAdd.collectAll((el) => el.classList.contains('is-fusion'))).toHaveLength(1);
      // Remove the last equipped wick (wick_remnant_ember) -> returns to single-element frost & clears 「融」
      const removeBtns = root.collectAll(
        (el) => el.tagName === 'BUTTON' && el.textContent === '卸下',
      );
      removeBtns[removeBtns.length - 1]!.click();
      expect(
        root
          .collectAll((el) => el.dataset.matrixHand === 'straight')[0]!
          .collectAll((el) => el.classList.contains('is-fusion')),
      ).toHaveLength(0);

      // Dual-sect Preset 3 straight row DOES display 「融」 badge
      root.collectAll((el) => el.dataset.presetIndex === '3')[0]!.click();
      expect(
        root
          .collectAll((el) => el.dataset.matrixHand === 'straight')[0]!
          .collectAll((el) => el.classList.contains('is-fusion')),
      ).toHaveLength(1);

      // 6. Zero dynamic .innerHTML & zero English enum leaks in visible text across presets
      const forbiddenEnums = [
        'high_card',
        'full_house',
        'straight_flush',
        'two_pair',
        'three_of_a_kind',
        'four_of_a_kind',
        'five_of_a_kind',
      ];
      for (let i = 0; i < SANDBOX_PRESETS.length; i++) {
        root.collectAll((el) => el.dataset.presetIndex === String(i))[0]!.click();
        const visibleText = root.collectText();
        for (const token of forbiddenEnums) {
          expect(visibleText).not.toContain(token);
        }
      }
      const nonEmptyHtmlNodes = root.collectAll((n) => n.innerHTML !== '');
      expect(nonEmptyHtmlNodes.every((n) => n.innerHTML.trim().startsWith('<svg'))).toBe(true);

      // 7. New compare & matrix CSS rules contain zero vw/vh units and zero red-orange border/glow hexes
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID);
      expect(styleEl).not.toBeNull();
      const css = styleEl!.textContent;
      const compareIdx = css.indexOf('.iw-sb-compare-card');
      const tableIdx = css.indexOf('.iw-sb-log-table');
      expect(compareIdx).toBeGreaterThan(-1);
      expect(tableIdx).toBeGreaterThan(compareIdx);
      const newCssBlock = css.slice(compareIdx, tableIdx);
      expect(newCssBlock).not.toMatch(/\b\d+(?:\.\d+)?v[wh]\b/i);
      expect(newCssBlock.toUpperCase()).not.toContain('#C8412D');
      expect(newCssBlock.toUpperCase()).not.toContain('#E03A2E');
      expect(newCssBlock.toUpperCase()).not.toContain('#FF3322');
      expect(newCssBlock).toContain('.iw-sb-matrix-row');
      expect(newCssBlock).toContain('.iw-sb-mash-toggle');
    } finally {
      sandbox.destroy();
    }

    // State cleanly reset after destroy
    expect(sandbox.getLastResult()).toBeNull();
    expect(sandbox.getLastCombatPreview()).toBeNull();
    expect(sandbox.getLastBuildMatrix()).toBeNull();
    expect(doc.winListeners.get('keydown') ?? []).toHaveLength(0);
    expect(root.children).toHaveLength(0);
  });
});

describe('ScoringSandbox · Red-Team Audit Regression Suite (#1, #2, #4, #5, #6)', () => {
  it('Fix #1 (P0): auto-derives real thunder chains (17 on Preset 3, +2 on thunder_disciple), supports manual override toggle without focus loss, and applies walker global damagePct (book_burner 1.08x)', () => {
    const thunderPreset = SANDBOX_PRESETS[3]!;
    expect(thunderPreset.id).toBe('thunder_straight');

    // 1. Auto thunder chains by default (overrideThunderChains omitted / false) -> real 17 chains matching scoreHand
    const autoCtx = buildCtxFromPreset(thunderPreset);
    const autoSnap = evaluateSandboxHandSnapshot(thunderPreset.cards, autoCtx);
    expect(autoSnap.autoThunderChains).toBe(17);
    expect(autoSnap.resolvedThunderChains).toBe(17);
    expect(autoSnap.result.finalScore).toBeGreaterThan(85000);

    // Verify 1:1 exact match against raw scoreHand without overrideThunderChains
    const evalOpts = collectHandEvalOptions(thunderPreset.wicks, WICKS_BY_ID);
    const directEval = evaluateHand(thunderPreset.cards, evalOpts);
    const directRes = scoreHand(directEval, {
      handLevels: { [directEval.handType]: thunderPreset.handLevel ?? 1 },
      handStatsTable: HAND_BASE_STATS,
      wicks: thunderPreset.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [{ id: 'h0', element: 'frost', rank: 5, seal: 'none' }],
      walkerId: 'lantern_bearer',
      inkDrops: thunderPreset.inkDrops ?? 100,
      dashesRecently: thunderPreset.dashesRecently ?? 0,
      nightNumber: thunderPreset.night ?? 5,
      isBossNight: false,
      rng: createDetRng(),
    });
    expect(autoSnap.result.finalScore).toBe(directRes.finalScore);

    // 2. Switching walkerId to thunder_disciple adds +2 real chains (17 -> 19) and raises finalScore
    const discipleSnap = evaluateSandboxHandSnapshot(thunderPreset.cards, {
      ...autoCtx,
      walkerId: 'thunder_disciple',
    });
    expect(discipleSnap.autoThunderChains).toBe(19);
    expect(discipleSnap.resolvedThunderChains).toBe(19);
    expect(discipleSnap.result.finalScore).toBeGreaterThan(autoSnap.result.finalScore);

    // 3. Explicit manual override (overrideThunderChains: true, thunderChains: 5) clamps deterministically
    const overrideSnap = evaluateSandboxHandSnapshot(thunderPreset.cards, {
      ...autoCtx,
      overrideThunderChains: true,
      thunderChains: 5,
    });
    expect(overrideSnap.autoThunderChains).toBe(17);
    expect(overrideSnap.resolvedThunderChains).toBe(5);
    expect(overrideSnap.result.finalScore).toBeLessThan(autoSnap.result.finalScore);
    expect(overrideSnap.result.finalScore).toBe(60515);

    // 4. Walker global damagePct: book_burner === 1.08x vs lantern_bearer === 1.0x
    const sampleCards: Card[] = [
      { id: 'bb_1', element: 'ember', rank: 10, seal: 'none' },
      { id: 'bb_2', element: 'ember', rank: 10, seal: 'none' },
    ];
    const sampleEval = evaluateHand(sampleCards);
    const baseScoreRes = scoreHand(sampleEval, {
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      walkerId: 'lantern_bearer',
      rng: createDetRng(),
    });
    // Use an exact-divisible finalScore synthetic copy so 0.55 * 1.0 * 1.08 has zero rounding ambiguity
    const exactRes = { ...baseScoreRes, finalScore: 10000 };
    const pLantern = computeSandboxCombatPreview(exactRes, {
      walkerId: 'lantern_bearer',
      nightNumber: 5,
      spellCoefficient: 1.0,
    });
    const pBurner = computeSandboxCombatPreview(exactRes, {
      walkerId: 'book_burner',
      nightNumber: 5,
      spellCoefficient: 1.0,
    });
    expect(pLantern.walkerDamageMult).toBe(1);
    expect(pBurner.walkerDamageMult).toBe(1.08);
    expect(pLantern.singleTriggerDamage).toBe(5500);
    expect(pBurner.singleTriggerDamage).toBe(Math.round(5500 * 1.08));
    expect(pBurner.singleTriggerDamage / pLantern.singleTriggerDamage).toBeCloseTo(1.08, 6);

    // 5. DOM test: thunderChains checkbox/readout updates live without rebuilding left column & book_burner badge renders
    const doc = new MockSbDoc();
    const root = new MockSbEl(doc, 'div');
    const sandbox = new ScoringSandbox();
    sandbox.mount(root as unknown as HTMLElement);
    try {
      root.collectAll((el) => el.dataset.presetIndex === '3')[0]!.click();
      const autoSpan = root.collectAll((el) => el.dataset.ctxAuto === 'thunderChains')[0]!;
      const overrideBox = root.collectAll(
        (el) => el.dataset.ctxField === 'overrideThunderChains',
      )[0]!;
      const chainsInput = root.collectAll((el) => el.dataset.ctxField === 'thunderChains')[0]!;
      expect(overrideBox.checked).toBe(false);
      expect(autoSpan.textContent).toBe('自动 17 跳');
      expect(sandbox.getLastResult()!.finalScore).toBe(autoSnap.result.finalScore);

      // Typing into thunderChains input auto-enables override WITHOUT rebuilding left column
      chainsInput.value = '5';
      chainsInput.dispatch('input');
      expect(overrideBox.checked).toBe(true);
      expect(root.collectAll((el) => el.dataset.ctxField === 'thunderChains')[0]).toBe(chainsInput);
      expect(sandbox.getLastResult()!.finalScore).toBe(60515);

      // Unchecking override immediately returns to auto 17 chains
      overrideBox.checked = false;
      overrideBox.dispatch('change');
      expect(sandbox.getLastResult()!.finalScore).toBe(autoSnap.result.finalScore);
      expect(autoSpan.textContent).toBe('自动 17 跳');

      // Switching walkerId to thunder_disciple updates readout to 19 chains live
      const walkerSel = root.collectAll((el) => el.dataset.ctxField === 'walkerId')[0]!;
      walkerSel.value = 'thunder_disciple';
      walkerSel.dispatch('change');
      expect(autoSpan.textContent).toBe('自动 19 跳');
      expect(sandbox.getLastResult()!.finalScore).toBe(discipleSnap.result.finalScore);

      // Switching walkerId to book_burner displays walker +8% note in .iw-sb-summary-line
      walkerSel.value = 'book_burner';
      walkerSel.dispatch('change');
      const summaryLineText = root
        .collectAll((el) => el.classList.contains('iw-sb-summary-line'))[0]!
        .collectText();
      expect(summaryLineText).toContain('含行者 +8%');
      expect(sandbox.getLastCombatPreview()!.walkerDamageMult).toBe(1.08);

      // Loading any preset resets overrideThunderChains back to false
      chainsInput.value = '4';
      chainsInput.dispatch('input');
      expect(overrideBox.checked).toBe(true);
      root.collectAll((el) => el.dataset.presetIndex === '3')[0]!.click();
      const freshOverrideBox = root.collectAll(
        (el) => el.dataset.ctxField === 'overrideThunderChains',
      )[0]!;
      expect(freshOverrideBox.checked).toBe(false);
      expect(sandbox.getLastResult()!.finalScore).toBe(autoSnap.result.finalScore);
    } finally {
      sandbox.destroy();
    }
  });

  it('Fix #2 (Part 2): Preset 5 places wick_double_echo left of wick_boss_shears and ALL 7 SANDBOX_PRESETS pass analyzeWickOrderOptimization === null', () => {
    const shadowPreset = SANDBOX_PRESETS[5]!;
    expect(shadowPreset.id).toBe('shadow_full_house');
    expect(shadowPreset.wicks.map((w) => w.id)).toEqual([
      'wick_ghost_needle',
      'wick_paper_mask',
      'wick_double_echo',
      'wick_boss_shears',
    ]);

    for (const preset of SANDBOX_PRESETS) {
      expect(
        analyzeWickOrderOptimization(preset.wicks, WICKS_BY_ID),
        `Preset "${preset.id}" should have zero wick order inversions`,
      ).toBeNull();
    }
  });

  it('Fix #4 (P1): countTriggeredWicks detects active ruleModifiers (wick_all_in_ink on 3-card pair with kicker, wick_step_lightning on 4-card straight with 0 dashes)', () => {
    // 1. wick_all_in_ink on 3-card pair with kicker -> 1/1 (even though its scoringRule only fires on high_card)
    const pairWithKicker: Card[] = [
      { id: 'ai_1', element: 'ember', rank: 7, seal: 'none' },
      { id: 'ai_2', element: 'ember', rank: 7, seal: 'none' },
      { id: 'ai_3', element: 'frost', rank: 9, seal: 'cinnabar' },
    ];
    const allInCtx: SandboxEvalContext = {
      wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      walkerId: 'lantern_bearer',
      handLevel: 1,
      heldFrostCount: 1,
      inkDrops: 100,
      thunderChains: 3,
      burnedThisNight: 0,
      dashesRecently: 0,
      missingHpPct: 0,
      activeFormationNodes: 0,
      enemiesInsideFormation: 0,
      nightNumber: 5,
    };
    const allInSnap = evaluateSandboxHandSnapshot(pairWithKicker, allInCtx);
    expect(allInSnap.result.handType).toBe('pair');
    expect(allInSnap.result.scoringCardIds).toHaveLength(3);
    expect(allInSnap.activeWickCount).toBe(1);
    expect(
      countTriggeredWicks(pairWithKicker, allInCtx.wicks, allInSnap.result, allInSnap.preview),
    ).toBe(1);
    const allInMatrix = computeSandboxBuildMatrix(pairWithKicker, allInSnap, allInCtx);
    expect(allInMatrix.currentVsMash.currentActiveWicks).toBe(1);

    // Without kicker (2-card pair), all cards already score -> all_in_ink ruleModifier had no effect (0/1)
    const purePair: Card[] = pairWithKicker.slice(0, 2);
    const purePairSnap = evaluateSandboxHandSnapshot(purePair, allInCtx);
    expect(purePairSnap.activeWickCount).toBe(0);

    // 2. wick_step_lightning on 4-card straight with dashesRecently === 0 -> 1/1 via straightMinCards: 4
    const fourCardStraight: Card[] = [
      { id: 'sl_1', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'sl_2', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'sl_3', element: 'shadow', rank: 5, seal: 'none' },
      { id: 'sl_4', element: 'shadow', rank: 6, seal: 'none' },
    ];
    const stepCtx: SandboxEvalContext = {
      ...allInCtx,
      wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
      dashesRecently: 0,
    };
    const stepSnap = evaluateSandboxHandSnapshot(fourCardStraight, stepCtx);
    expect(stepSnap.result.handType).toBe('straight');
    expect(stepSnap.result.steps.some((s) => s.sourceId === 'wick_step_lightning')).toBe(false);
    expect(stepSnap.activeWickCount).toBe(1);
    const stepMatrix = computeSandboxBuildMatrix(fourCardStraight, stepSnap, stepCtx);
    expect(stepMatrix.currentVsMash.currentActiveWicks).toBe(1);
  });

  it('Fix #5 (P1): ALL 5 core archetype presets match their honest matrix ★最优 (including 3+2 steam_fusion full_house), expose unsealed apples-to-apples ratio, and flag snapped_string empty-hand assumption', () => {
    const expectedBestByPresetId: readonly [string, string][] = [
      ['steam_fusion', 'full_house'],
      ['thunder_straight', 'straight'],
      ['formation_trigram', 'full_house'],
      ['shadow_full_house', 'full_house'],
      ['frost_flush', 'flush'],
    ];

    for (const [presetId, expectedBestId] of expectedBestByPresetId) {
      const preset = SANDBOX_PRESETS.find((p) => p.id === presetId)!;
      expect(preset).toBeDefined();
      const ctx = buildCtxFromPreset(preset);
      const snap = evaluateSandboxHandSnapshot(preset.cards, ctx);
      const matrix = computeSandboxBuildMatrix(preset.cards, snap, ctx);

      expect(matrix.bestEntry.id, `Preset "${presetId}" should match its own ★最优`).toBe(
        expectedBestId,
      );
      expect(matrix.assumesEmptyHandAfterCast).toBe(false);

      // Wax-seal apples-to-apples transparency
      expect(matrix.currentVsMash.sealCount).toBeGreaterThan(0);
      expect(matrix.currentVsMash.unsealedBurstDamage).toBeGreaterThan(0);
      expect(matrix.currentVsMash.unsealedBurstDamage).toBeLessThan(
        matrix.currentVsMash.currentBurstDamage,
      );
      expect(matrix.currentVsMash.unsealedRatioVsMash).toBeLessThan(
        matrix.currentVsMash.ratioVsMash,
      );
    }

    // Preset 4 (formation_trigram) plays 5 Frost Full House & activates 3杂 · 诸子杂谈
    const formationPreset = SANDBOX_PRESETS.find((p) => p.id === 'formation_trigram')!;
    const formationSnap = evaluateSandboxHandSnapshot(
      formationPreset.cards,
      buildCtxFromPreset(formationPreset),
    );
    expect(formationSnap.result.handType).toBe('full_house');
    expect(
      formationSnap.result.activeSectBonuses.some((b) => b.tier.label === '3杂 · 诸子杂谈'),
    ).toBe(true);

    // Preset 2 (snapped_string_clear) flags assumesEmptyHandAfterCast === true
    const snappedPreset = SANDBOX_PRESETS.find((p) => p.id === 'snapped_string_clear')!;
    const snappedCtx = buildCtxFromPreset(snappedPreset);
    const snappedSnap = evaluateSandboxHandSnapshot(snappedPreset.cards, snappedCtx);
    const snappedMatrix = computeSandboxBuildMatrix(snappedPreset.cards, snappedSnap, snappedCtx);
    expect(snappedMatrix.assumesEmptyHandAfterCast).toBe(true);
  });

  it('Fix #6 (P2): renders plain Chinese 波动± & 方差, explicit 连放×2·单发分 / 引阵·单发分 labels, wax-seal & empty-hand hints, and ZERO raw Greek σ± across all presets', () => {
    const doc = new MockSbDoc();
    const root = new MockSbEl(doc, 'div');
    const sandbox = new ScoringSandbox();
    sandbox.mount(root as unknown as HTMLElement);

    try {
      // 1. Preset 1 (steam_fusion) -> fusion_two_pair & full_house both show 连放×2·单发分, 3+2 full_house wins ★最优, & compare reason shows 去蜡封同口径
      root.collectAll((el) => el.dataset.presetIndex === '1')[0]!.click();
      const steamFusionRow = root.collectAll((el) => el.dataset.matrixHand === 'fusion_two_pair')[0]!;
      const steamFullHouseRow = root.collectAll((el) => el.dataset.matrixHand === 'full_house')[0]!;
      expect(steamFullHouseRow.dataset.isBest).toBe('true');
      expect(steamFullHouseRow.collectText()).toContain('连放×2·单发分');
      expect(steamFusionRow.collectText()).toContain('连放×2·单发分');
      expect(steamFusionRow.collectText()).toContain('波动±');
      expect(steamFusionRow.collectText()).toContain('方差');
      const steamReason = root
        .collectAll((el) => el.classList.contains('iw-sb-compare-reason'))[0]!
        .collectText();
      expect(steamReason).toContain('去蜡封同口径');
      expect(steamReason).toContain('含 2 蜡封');

      // 2. Preset 4 (formation_trigram) -> full_house row shows 引阵·单发分
      root.collectAll((el) => el.dataset.presetIndex === '4')[0]!.click();
      const formFullHouseRow = root.collectAll((el) => el.dataset.matrixHand === 'full_house')[0]!;
      expect(formFullHouseRow.dataset.isBest).toBe('true');
      expect(formFullHouseRow.collectText()).toContain('引阵·单发分');
      expect(formFullHouseRow.title).toContain('墨阵引爆');

      // 3. Preset 2 (snapped_string_clear) -> matrix header hint explicitly shows 假设清手(留0张)
      root.collectAll((el) => el.dataset.presetIndex === '2')[0]!.click();
      const snappedHint = root
        .collectAll((el) => el.classList.contains('iw-sb-matrix-hint'))[0]!
        .textContent;
      expect(snappedHint).toContain('假设清手(留0张)');

      // 4. ZERO raw Greek σ± anywhere in visible sandbox text across all 7 presets
      for (let i = 0; i < SANDBOX_PRESETS.length; i++) {
        root.collectAll((el) => el.dataset.presetIndex === String(i))[0]!.click();
        const visibleText = root.collectText();
        expect(visibleText).not.toContain('σ±');
        const rows = root.collectAll((el) => el.classList.contains('iw-sb-matrix-row'));
        for (const r of rows) {
          const rt = r.collectText();
          expect(rt).toContain('波动±');
          expect(rt).toContain('方差');
          expect(rt).not.toContain('σ±');
        }
      }
    } finally {
      sandbox.destroy();
    }
  });
});

describe('ScoringSandbox · Red-Team Round 4 Regressions ([RT4-P1-2], [RT4-P2-6])', () => {
  it('[RT4-P1-2A]: multi-element builds generate 3+2 fusion full_house samples; steam_fusion full_house fuses ember_frost, averages > 30,000 burst, and wins ★最优', () => {
    const steamPreset = SANDBOX_PRESETS[1]!;
    expect(steamPreset.id).toBe('steam_fusion');

    const ctx = buildCtxFromPreset(steamPreset);
    const snap = evaluateSandboxHandSnapshot(steamPreset.cards, ctx);
    const matrix = computeSandboxBuildMatrix(steamPreset.cards, snap, ctx);
    const fullHouseEntry = matrix.entries.find((e) => e.id === 'full_house')!;

    expect(matrix.elements.hasMultiElementWicks).toBe(true);
    expect(fullHouseEntry.hasFusion).toBe(true);
    expect(fullHouseEntry.snapshot.result.fusionType).toBe('ember_frost');
    expect(fullHouseEntry.meanBurst).toBeGreaterThan(30000);
    expect(matrix.bestEntry.id).toBe('full_house');
    expect(fullHouseEntry.isBest).toBe(true);

    // Single-element presets must still keep pure 5-card primary full_house (zero spurious fusion)
    const shadowPreset = SANDBOX_PRESETS[5]!;
    const shadowCtx = buildCtxFromPreset(shadowPreset);
    const shadowSnap = evaluateSandboxHandSnapshot(shadowPreset.cards, shadowCtx);
    const shadowMatrix = computeSandboxBuildMatrix(shadowPreset.cards, shadowSnap, shadowCtx);
    const shadowFh = shadowMatrix.entries.find((e) => e.id === 'full_house')!;
    expect(shadowMatrix.elements.hasMultiElementWicks).toBe(false);
    expect(shadowFh.snapshot.result.fusionType).toBeNull();
  });

  it('[RT4-P1-2B]: computeSandboxCombatPreview applies 0.9x solo chain scale for ember_thunder (finalScore 1000 -> 668, matching CombatSim.ts:3557)', () => {
    const emberThunderCards: Card[] = [
      { id: 'et_1', element: 'ember', rank: 7, seal: 'none' },
      { id: 'et_2', element: 'ember', rank: 7, seal: 'none' },
      { id: 'et_3', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'et_4', element: 'thunder', rank: 5, seal: 'none' },
    ];
    const ev = evaluateHand(emberThunderCards);
    expect(ev.fusionType).toBe('ember_thunder');
    const baseRes = scoreHand(ev, {
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      walkerId: 'lantern_bearer',
      rng: createDetRng(),
    });
    const syntheticRes = { ...baseRes, finalScore: 1000, extraCasts: 0 };

    const preview = computeSandboxCombatPreview(syntheticRes, {
      walkerId: 'lantern_bearer',
      nightNumber: 5,
    });
    expect(preview.spellCoefficient).toBeCloseTo(1.35, 6);
    expect(preview.singleTriggerDamage).toBe(668);
    expect(preview.mainCastTotalDamage).toBe(668);
    expect(preview.totalBurstDamage).toBe(668);

    // Formation Master detonation echo still uses un-scaled baseDamage * detMult (matching CombatSim.ts:4013, 4092)
    const fmPreview = computeSandboxCombatPreview(syntheticRes, {
      walkerId: 'formation_master',
      nightNumber: 5,
      activeFormationNodes: 3,
      enemiesInsideFormation: 4,
    });
    expect(fmPreview.singleTriggerDamage).toBe(668);
    expect(fmPreview.formation?.echoDamage).toBe(Math.round(1000 * 0.55 * 1.35 * 0.72));
  });

  it('[RT4-P2-6]: thunderChains input syncs with autoThunderChains (17 on Preset 3, 19 on thunder_disciple) and starts from 17 rather than 5 when toggling manual override', () => {
    const doc = new MockSbDoc();
    const root = new MockSbEl(doc, 'div');
    const sandbox = new ScoringSandbox();
    sandbox.mount(root as unknown as HTMLElement);

    try {
      // Load Preset #4 「雷链顺子」(index 3)
      root.collectAll((el) => el.dataset.presetIndex === '3')[0]!.click();
      const autoSpan = root.collectAll((el) => el.dataset.ctxAuto === 'thunderChains')[0]!;
      const overrideBox = root.collectAll(
        (el) => el.dataset.ctxField === 'overrideThunderChains',
      )[0]!;
      const chainsInput = root.collectAll((el) => el.dataset.ctxField === 'thunderChains')[0]!;

      const autoScore = sandbox.getLastResult()!.finalScore;
      expect(autoSpan.textContent).toBe('自动 17 跳');
      expect(overrideBox.checked).toBe(false);
      expect(chainsInput.value).toBe('17');

      // Toggling manual override on MUST start from current auto 17 chains (NO drop to stale 5!)
      overrideBox.checked = true;
      overrideBox.dispatch('change');
      expect(chainsInput.value).toBe('17');
      expect(sandbox.getLastResult()!.finalScore).toBe(autoScore);

      // Uncheck back to auto -> switching walker to thunder_disciple updates input value to '19'
      overrideBox.checked = false;
      overrideBox.dispatch('change');
      const walkerSel = root.collectAll((el) => el.dataset.ctxField === 'walkerId')[0]!;
      walkerSel.value = 'thunder_disciple';
      walkerSel.dispatch('change');
      expect(autoSpan.textContent).toBe('自动 19 跳');
      expect(chainsInput.value).toBe('19');

      // When input currently has focus (doc.activeElement === chainsInput), auto sync must NOT clobber typed text
      doc.activeElement = chainsInput;
      chainsInput.value = '12';
      walkerSel.value = 'lantern_bearer';
      walkerSel.dispatch('change');
      expect(chainsInput.value).toBe('12');
      doc.activeElement = null;
    } finally {
      sandbox.destroy();
    }
  });
});
