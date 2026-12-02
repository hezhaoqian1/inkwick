import { describe, expect, it } from 'vitest';
import {
  DUAL_SECT_WICKS,
  ELEMENT_META,
  EXCLUSIVE_WICKS,
  HAND_BASE_STATS,
  SECTS,
  WICKS_BY_ID,
} from '../../src/data';
import { evaluateHand } from '../../src/sim/cards/handEvaluator';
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
import type { Card, Rng, WickState } from '../../src/sim/contracts';
import {
  SANDBOX_SPELL_SCORE_DAMAGE_SCALE,
  ScoringSandbox,
  computeSandboxCombatPreview,
} from '../../src/ui/ScoringSandbox';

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
