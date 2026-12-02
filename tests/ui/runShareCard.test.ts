import { describe, expect, it } from 'vitest';
import { RunResultUI, type RunCopyKind } from '../../src/ui/RunResultUI';
import { WalkerSelectUI, type RunStartPayload } from '../../src/ui/WalkerSelectUI';
import {
  formatRunShareText,
  normalizeRunShareSeed,
  parseRunShareImport,
  resolveRunShareImport,
  type RunResultSummary,
} from '../../src/ui/metaUiViewModel';

class ShareEl {
  id = '';
  tagName: string;
  private _cls = '';
  textContent = '';
  innerHTML = '';
  title = '';
  type = '';
  value = '';
  readOnly = false;
  rows = 1;
  scrollTop = 0;
  scrollHeight = 320;
  clientHeight = 320;
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: ShareEl[] = [];
  parent: ShareEl | null = null;
  ownerDocument: ShareDoc;
  listeners = new Map<string, ((ev?: unknown) => void)[]>();
  style: Record<string, unknown> = { setProperty: () => undefined };
  selectedCount = 0;
  focusedCount = 0;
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

  constructor(doc: ShareDoc, tag: string) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this._cls;
  }

  set className(v: string) {
    this._cls = v;
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }

  appendChild(child: ShareEl): ShareEl {
    if (child.parent) {
      child.parent.children = child.parent.children.filter((c) => c !== child);
    }
    child.parent = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: (ShareEl | string)[]): void {
    for (const n of nodes) {
      if (typeof n !== 'string') this.appendChild(n);
    }
  }

  replaceChildren(...nodes: (ShareEl | string)[]): void {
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

  removeEventListener(type: string, fn: (ev?: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      arr.filter((f) => f !== fn),
    );
  }

  click(): void {
    for (const fn of this.listeners.get('click') ?? []) fn();
  }

  dispatch(type: string, ev?: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }

  focus(): void {
    this.focusedCount += 1;
  }

  select(): void {
    this.selectedCount += 1;
  }

  findAll(predicate: (el: ShareEl) => boolean): ShareEl[] {
    const out: ShareEl[] = [];
    const walk = (node: ShareEl) => {
      if (predicate(node)) out.push(node);
      for (const c of node.children) walk(c);
    };
    walk(this);
    return out;
  }
}

class ShareDoc {
  head: ShareEl;
  body: ShareEl;
  nextTimerId = 1;
  activeTimers = new Map<number, () => void>();
  execCommandResult = false;
  execCommandCalls = 0;
  defaultView: {
    setTimeout: (fn: () => void, ms?: number) => number;
    clearTimeout: (id: number) => void;
    requestAnimationFrame: (fn: () => void) => number;
    cancelAnimationFrame: (id: number) => void;
    navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } };
  };

  constructor() {
    this.head = new ShareEl(this, 'head');
    this.body = new ShareEl(this, 'body');
    this.defaultView = {
      setTimeout: (fn) => {
        const id = this.nextTimerId++;
        this.activeTimers.set(id, fn);
        return id;
      },
      clearTimeout: (id) => {
        this.activeTimers.delete(id);
      },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => undefined,
    };
  }

  createElement(tag: string): ShareEl {
    return new ShareEl(this, tag);
  }

  getElementById(id: string): ShareEl | null {
    const walk = (node: ShareEl): ShareEl | null => {
      if (node.id === id) return node;
      for (const c of node.children) {
        const found = walk(c);
        if (found) return found;
      }
      return null;
    };
    return walk(this.head) ?? walk(this.body);
  }

  execCommand(cmd: string): boolean {
    if (cmd === 'copy') {
      this.execCommandCalls += 1;
      return this.execCommandResult;
    }
    return false;
  }

  flushTimers(): void {
    const entries = [...this.activeTimers.entries()];
    this.activeTimers.clear();
    for (const [, fn] of entries) fn();
  }
}

function makeSampleSummary(overrides: Partial<RunResultSummary> = {}): RunResultSummary {
  return {
    victory: true,
    reachedNight: 20,
    maxNights: 20,
    walkerId: 'formation_master',
    arenaMapId: 'winding_pavilion',
    lampRank: 7,
    seed: '  INK-20261203  ',
    isDailyChallenge: true,
    durationSeconds: 1002,
    totalCasts: 148,
    cardsDrawn: 420,
    cardsBurnedOut: 34,
    highestSingleScore: 47587,
    totalKills: 412,
    wicks: [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
      { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
      { id: 'wick_bagua_lantern', sect: 'misc', stacks: 4 },
    ],
    weapons: [
      { id: 'brush_edge', tier: 3, cooldownRemaining: 0 },
      { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
    ],
    ownedItemIds: ['xuan_paper_vest', 'xuan_paper_vest', 'cinnabar_tea'],
    manualLevels: { flush: 4, two_pair: 3 },
    newUnlocks: [],
    unlockedAchievementIds: [],
    lifetimeStats: {},
    ...overrides,
  };
}

describe('RunResultUI · One-Click Sumi-e Run Share & Seed Copy', () => {
  it('formatRunShareText generates complete single-source Chinese summary with zero enum leaks or NaN', () => {
    expect(normalizeRunShareSeed('  abc-123  ')).toBe('abc-123');
    expect(normalizeRunShareSeed('   ')).toBe('');

    const fullText = formatRunShareText(makeSampleSummary());
    expect(fullText).toContain('【墨烛牌局 · 破晓长明 · 活过二十夜】');
    expect(fullText).toContain('行者：阵图师');
    expect(fullText).toContain('斗场：曲水墨庭');
    expect(fullText).toContain('灯阶 7');
    expect(fullText).toContain('种子：INK-20261203（每日挑战）');
    expect(fullText).toContain('20 / 20 夜');
    expect(fullText).toContain('峰值单发：47,587');
    expect(fullText).toContain('共鸣：3杂 · 诸子杂谈');
    expect(fullText).toContain('灯芯（左→右）：寒砚 → 落子灯 → 三才阵芯 → 八卦走马灯(×4)');
    expect(fullText).toContain('兵刃：笔锋 T3 / 符镖 T2');
    expect(fullText).toContain('诀谱：两对 Lv.3 · 同元素 Lv.4');
    expect(fullText).toContain('器物：3 件');
    expect(fullText).not.toContain('formation_master');
    expect(fullText).not.toContain('winding_pavilion');
    expect(fullText).not.toContain('NaN');
    expect(fullText).not.toContain('undefined');

    // Minimal defeat run without map, wicks, weapons, manuals, or seed
    const minimalText = formatRunShareText(
      makeSampleSummary({
        victory: false,
        reachedNight: 3,
        arenaMapId: undefined,
        isDailyChallenge: false,
        seed: '   ',
        lampRank: Number.NaN,
        wicks: [],
        weapons: [],
        ownedItemIds: [],
        manualLevels: {},
      }),
    );
    expect(minimalText).toContain('【墨烛牌局 · 灯灭墨散 · 止步第 3 夜】');
    expect(minimalText).not.toContain('斗场：');
    expect(minimalText).toContain('灯阶 1');
    expect(minimalText).toContain('种子：—');
    expect(minimalText).toContain('共鸣：自由混搭');
    expect(minimalText).toContain('灯芯（左→右）：无');
    expect(minimalText).not.toContain('兵刃：');
  });

  it('wires top seed chip & bottom copy report button, restores labels via managed timers, falls back to readonly tray when clipboard fails, and cleans up on destroy', async () => {
    const doc = new ShareDoc();
    const root = new ShareEl(doc, 'div');
    const copiedLog: { text: string; kind: RunCopyKind }[] = [];
    let allowCopy = true;

    const ui = new RunResultUI({
      onCopyText: (text, kind) => {
        copiedLog.push({ text, kind });
        return allowCopy;
      },
    });
    ui.mount(root as unknown as HTMLElement);

    try {
      const summary = makeSampleSummary();
      ui.update(summary);

      const flushMicrotasks = async () => {
        await Promise.resolve();
        await Promise.resolve();
      };

      // 1. Seed chip copy succeeds -> turns copied state -> resets after timer
      const seedBtn = root.findAll((el) => el.dataset.action === 'copy-seed')[0]!;
      expect(seedBtn.textContent).toBe('种子 INK-20261203 ⧉');
      seedBtn.click();
      await flushMicrotasks();
      expect(copiedLog).toHaveLength(1);
      expect(copiedLog[0]).toEqual({ text: 'INK-20261203', kind: 'seed' });
      expect(seedBtn.classList.contains('is-copied')).toBe(true);
      expect(seedBtn.textContent).toBe('✓ 已复制种子 INK-20261203');

      // 2. Report copy succeeds -> copies exact formatRunShareText -> resets cleanly
      const reportBtn = root.findAll((el) => el.dataset.action === 'copy-report')[0]!;
      expect(reportBtn.textContent).toBe('复制本局战报');
      reportBtn.click();
      await flushMicrotasks();
      expect(copiedLog).toHaveLength(2);
      expect(copiedLog[1]!.kind).toBe('report');
      expect(copiedLog[1]!.text).toContain('【墨烛牌局 · 破晓长明 · 活过二十夜】');
      expect(reportBtn.classList.contains('is-copied')).toBe(true);
      expect(reportBtn.textContent).toBe('✓ 已复制水墨战报');

      expect(doc.activeTimers.size).toBe(2);
      doc.flushTimers();
      expect(seedBtn.classList.contains('is-copied')).toBe(false);
      expect(seedBtn.textContent).toBe('种子 INK-20261203 ⧉');
      expect(reportBtn.classList.contains('is-copied')).toBe(false);
      expect(reportBtn.textContent).toBe('复制本局战报');

      // 3. When clipboard fails even right after a prior success, clears copied label & opens full readonly fallback tray at scrollTop=0
      allowCopy = true;
      reportBtn.click();
      await flushMicrotasks();
      expect(reportBtn.classList.contains('is-copied')).toBe(true);

      allowCopy = false;
      reportBtn.click();
      await flushMicrotasks();
      expect(reportBtn.classList.contains('is-copied')).toBe(false);
      expect(reportBtn.textContent).toBe('复制本局战报');
      const fallbackTray = root.findAll((el) =>
        el.classList.contains('iw-result-share-fallback'),
      )[0]!;
      expect(fallbackTray.style.display).toBe('flex');
      const ta = fallbackTray.findAll((el) => el.tagName === 'TEXTAREA')[0]!;
      expect(ta.readOnly).toBe(true);
      expect(ta.rows).toBe(6);
      expect(ta.scrollTop).toBe(0);
      expect(ta.value).toContain('行者：阵图师');
      expect(ta.selectedCount).toBeGreaterThanOrEqual(1);

      const closeBtn = fallbackTray.findAll((el) =>
        el.classList.contains('iw-result-share-close'),
      )[0]!;
      closeBtn.click();
      expect(fallbackTray.style.display).toBe('none');

      // Re-open fallback on failure, then verify subsequent copy success auto-hides fallback tray
      reportBtn.click();
      await flushMicrotasks();
      expect(fallbackTray.style.display).toBe('flex');
      allowCopy = true;
      reportBtn.click();
      await flushMicrotasks();
      expect(fallbackTray.style.display).toBe('none');
      expect(reportBtn.classList.contains('is-copied')).toBe(true);
      doc.flushTimers();

      // 4. Empty seed renders static span instead of interactive copy-seed button
      ui.update(makeSampleSummary({ seed: '   ' }));
      expect(root.findAll((el) => el.dataset.action === 'copy-seed')).toHaveLength(0);
      expect(
        root.findAll((el) => el.classList.contains('iw-result-chip') && el.textContent === '种子 —'),
      ).toHaveLength(1);

      // 5. Async copy resolving after destroy() is safely ignored (renderVersion race guard) & timers cleared
      let resolveDelayed!: (ok: boolean) => void;
      const raceUi = new RunResultUI({
        onCopyText: () =>
          new Promise<boolean>((resolve) => {
            resolveDelayed = resolve;
          }),
      });
      const raceRoot = new ShareEl(doc, 'div');
      raceUi.mount(raceRoot as unknown as HTMLElement);
      raceUi.update(summary);
      const raceReportBtn = raceRoot.findAll((el) => el.dataset.action === 'copy-report')[0]!;
      raceReportBtn.click();
      raceUi.destroy();
      resolveDelayed(true);
      await flushMicrotasks();
      expect(raceReportBtn.classList.contains('is-copied')).toBe(false);
      expect(doc.activeTimers.size).toBe(0);

      // 6. Trigger copy right before destroy -> active timers cleared cleanly
      allowCopy = true;
      ui.update(summary);
      root.findAll((el) => el.dataset.action === 'copy-report')[0]!.click();
      await flushMicrotasks();
      expect(doc.activeTimers.size).toBe(1);
    } finally {
      ui.destroy();
    }

    expect(doc.activeTimers.size).toBe(0);
    expect(root.children).toHaveLength(0);
  });

  it('uses navigator.clipboard first and falls back to execCommand copy without crashing when no onCopyText callback is provided', async () => {
    const doc = new ShareDoc();
    let clipWritten = '';
    doc.defaultView.navigator = {
      clipboard: {
        writeText: async (text: string) => {
          clipWritten = text;
        },
      },
    };
    const root = new ShareEl(doc, 'div');
    const ui = new RunResultUI();
    ui.mount(root as unknown as HTMLElement);

    try {
      ui.update(makeSampleSummary());
      root.findAll((el) => el.dataset.action === 'copy-seed')[0]!.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(clipWritten).toBe('INK-20261203');

      // Simulate clipboard throwing -> falls back to execCommand('copy') and removes temp textarea
      doc.defaultView.navigator = {
        clipboard: {
          writeText: async () => {
            throw new Error('denied');
          },
        },
      };
      doc.execCommandResult = true;
      root.findAll((el) => el.dataset.action === 'copy-report')[0]!.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(doc.execCommandCalls).toBe(1);
      expect(doc.body.children).toHaveLength(0);
    } finally {
      ui.destroy();
    }
  });

  it('round-trips formatRunShareText -> parseRunShareImport -> WalkerSelectUI auto-fill (with locked-walker & lamp-cap safe fallbacks) and Daily Challenge seed copy', async () => {
    const flushMicrotasks = async () => {
      await Promise.resolve();
      await Promise.resolve();
    };

    // 1. Plain seed strings return null from parseRunShareImport (never interfere with normal typing)
    expect(parseRunShareImport('INK-20261203')).toBeNull();
    expect(parseRunShareImport('   ')).toBeNull();
    expect(parseRunShareImport('行者：不存在的角色')).toBeNull();

    // 2. Round-trip parsing of real formatRunShareText output
    const shareText = formatRunShareText(makeSampleSummary());
    const parsed = parseRunShareImport(shareText);
    expect(parsed).toEqual({
      seed: 'INK-20261203',
      walkerId: 'formation_master',
      arenaMapId: 'winding_pavilion',
      lampRank: 7,
    });

    // Placeholder seed (—) resolves to seed: null while still extracting walker/lamp
    const noSeedText = formatRunShareText(
      makeSampleSummary({ seed: '', arenaMapId: undefined, lampRank: 4 }),
    );
    expect(parseRunShareImport(noSeedText)).toEqual({
      seed: null,
      walkerId: 'formation_master',
      arenaMapId: null,
      lampRank: 4,
    });

    // 3. resolveRunShareImport clamps locked walker & over-cap lamp cleanly
    const partialRes = resolveRunShareImport(parsed!, {
      unlockedWalkerIds: new Set(['lantern_bearer']),
      highestClearedLampByWalker: { lantern_bearer: 2 }, // maxUnlockedLampRank = 3
      currentWalkerId: 'lantern_bearer',
      currentArenaMapId: 'courtyard',
      currentLampRank: 1,
      currentSeed: '',
    });
    expect(partialRes.walkerId).toBe('lantern_bearer');
    expect(partialRes.arenaMapId).toBe('winding_pavilion');
    expect(partialRes.lampRank).toBe(3);
    expect(partialRes.seed).toBe('INK-20261203');
    expect(partialRes.tone).toBe('partial');
    expect(partialRes.lockedWalkerName).toBe('阵图师');
    expect(partialRes.clampedLampFrom).toBe(7);
    expect(partialRes.feedbackText).toContain('行者「阵图师」未解锁');
    expect(partialRes.feedbackText).toContain('灯阶上限已调至 3 阶');

    // 4. WalkerSelectUI paste event + paste button + start payload + daily seed copy + destroy cleanup
    const doc = new ShareDoc();
    const root = new ShareEl(doc, 'div');
    let startedPayload: RunStartPayload | null = null;
    let clipToRead: string | null = shareText;
    const copiedDailySeeds: string[] = [];

    const selectUI = new WalkerSelectUI({
      onStartRun: (payload) => {
        startedPayload = payload;
      },
      onReadClipboardText: () => clipToRead,
      onCopyText: (text) => {
        copiedDailySeeds.push(text);
        return true;
      },
    });
    selectUI.mount(root as unknown as HTMLElement);

    try {
      selectUI.update({
        unlockedWalkerIds: new Set(['lantern_bearer', 'formation_master']),
        highestClearedLampByWalker: { lantern_bearer: 2, formation_master: 7 },
        dailyChallenge: {
          dateUtc: '2026-12-03',
          seed: 'DAILY-20261203',
          walkerId: 'formation_master',
          lampRank: 5,
          blessedWickId: 'wick_winter_ink',
          anomalyTitle: '霜夜惊蛰',
          anomalyDescription: '霜法持续冻结延长',
          attemptedToday: false,
          clearedToday: false,
          firstRunScore: null,
          bestScore: null,
        },
      });

      // Default load has NO feedback strip (0px layout impact on standard 720p)
      expect(root.findAll((el) => el.classList.contains('iw-seed-feedback'))).toHaveLength(0);

      // Click 「粘贴战报」 button -> auto-fills walker, arenaMap, lampRank, seed!
      const pasteBtn = root.findAll((el) => el.dataset.action === 'paste-share')[0]!;
      pasteBtn.click();
      await flushMicrotasks();

      const fb = root.findAll((el) => el.classList.contains('iw-seed-feedback'))[0]!;
      expect(fb.dataset.feedbackTone).toBe('success');
      expect(fb.findAll((el) => el.classList.contains('iw-seed-feedback-text'))[0]!.textContent).toContain(
        '阵图师 · 曲水墨庭 · 灯阶 7 · 种子 INK-20261203',
      );

      // Click start button -> payload matches imported run 1:1
      root.findAll((el) => el.classList.contains('iw-primary-cta'))[0]!.click();
      expect(startedPayload).toMatchObject({
        mode: 'standard',
        walkerId: 'formation_master',
        arenaMapId: 'winding_pavilion',
        lampRank: 7,
        customSeed: 'INK-20261203',
      });

      // Multi-line non-share text is rejected cleanly with Ctrl+V hint (not truncated into seedInput)
      clipToRead = '随便第一行\n随便第二行';
      root.findAll((el) => el.dataset.action === 'paste-share')[0]!.click();
      await flushMicrotasks();
      expect(
        root.findAll((el) => el.classList.contains('iw-seed-feedback'))[0]!.dataset.feedbackTone,
      ).toBe('hint');

      // Clipboard permission denied -> shows friendly Ctrl+V hint and focuses seed input
      clipToRead = null;
      root.findAll((el) => el.dataset.action === 'paste-share')[0]!.click();
      await flushMicrotasks();
      const hintFb = root.findAll((el) => el.classList.contains('iw-seed-feedback'))[0]!;
      expect(hintFb.dataset.feedbackTone).toBe('hint');
      expect(root.findAll((el) => el.classList.contains('iw-seed-input'))[0]!.focusedCount).toBeGreaterThanOrEqual(1);

      // Native paste event directly on seedInput bypasses 32-char truncation & calls preventDefault
      let prevented = false;
      const seedInput = root.findAll((el) => el.classList.contains('iw-seed-input'))[0]!;
      seedInput.dispatch('paste', {
        clipboardData: { getData: () => shareText },
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented).toBe(true);
      expect(
        root.findAll((el) => el.classList.contains('iw-seed-feedback'))[0]!.dataset.feedbackTone,
      ).toBe('success');

      // Switch to Daily Challenge tab -> click copy daily seed button
      const dailyTabBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.includes('每日挑战'),
      )[0]!;
      dailyTabBtn.click();
      const dailySeedBtn = root.findAll((el) => el.dataset.action === 'copy-daily-seed')[0]!;
      expect(dailySeedBtn.textContent).toBe('种子 DAILY-20261203 ⧉');
      dailySeedBtn.click();
      await flushMicrotasks();
      expect(copiedDailySeeds).toEqual(['DAILY-20261203']);
      expect(dailySeedBtn.classList.contains('is-copied')).toBe(true);
      expect(dailySeedBtn.textContent).toBe('✓ 已复制今日种子');
      expect(doc.activeTimers.size).toBe(1);
    } finally {
      selectUI.destroy();
    }

    expect(doc.activeTimers.size).toBe(0);
    expect(root.children).toHaveLength(0);
  });
});
