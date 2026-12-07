import { describe, expect, it, vi } from 'vitest';
import {
  ARENA_MAPS,
  ALL_ARENA_MAP_IDS,
  FROST_GLAZE_SPEED_MULT,
  SHALLOW_INK_SPEED_MULT,
  type ArenaMapMeta,
} from '../../src/sim/combat';
import type { ArenaMapId, WalkerId } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core/rng';
import { ACHIEVEMENTS, createDefaultMetaSave, META_SAVE_KEY } from '../../src/sim/meta';
import { createInitialShopPlayer, openNightShop } from '../../src/sim/shop/shopEngine';
import { HudUI } from '../../src/ui/HudUI';
import { RunResultUI } from '../../src/ui/RunResultUI';
import { SettingsModalUI } from '../../src/ui/SettingsModalUI';
import { ShopUI } from '../../src/ui/ShopUI';
import { WalkerSelectUI, type RunStartPayload } from '../../src/ui/WalkerSelectUI';
import { META_STYLE_ELEMENT_ID } from '../../src/ui/metaStyles';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  DEFAULT_LAMP_RANK_MODIFIERS,
  GRAPHICS_QUALITY_OPTIONS,
  KEYBIND_CHEATSHEET,
  WEAPON_TIER_ACCENT_COLORS,
  buildArenaMapSelectOptions,
  buildStarterDeckSelectCards,
  buildWalkerSelectCards,
  buildWeaponBuildSnapshot,
  clampLampRank,
  computeNextUnlockGoals,
  computeRunDiagnosisTips,
  computeRunMetricsView,
  formatArenaMapName,
  formatOwnedItemTooltip,
  formatRunShareText,
  getArenaMapAccentColor,
  getArenaMapShortCue,
  getArenaMapTooltip,
  getCumulativeLampModifiers,
  getExclusiveWicksForWalker,
  normalizeSeedInput,
  sanitizeAccessibilitySettings,
  type RunResultSummary,
} from '../../src/ui/metaUiViewModel';
import { UI_STYLE_ELEMENT_ID, UI_THEME, renderArenaMapSvg } from '../../src/ui/styles';

describe('Meta UI ViewModels (src/ui/metaUiViewModel.ts)', () => {
  it('builds all 6 walker select cards, always keeps lantern_bearer unlocked, and tracks selectable lamp ranks', () => {
    const unlocked = new Set<WalkerId>(['book_burner', 'thunder_disciple']);
    const cards = buildWalkerSelectCards(
      unlocked,
      {
        lantern_bearer: 3,
        book_burner: 10,
        thunder_disciple: 0,
      },
      'book_burner',
    );

    expect(cards).toHaveLength(7);

    const byId = Object.fromEntries(cards.map((c) => [c.walker.id, c]));
    expect(byId.formation_master!.unlocked).toBe(false);
    expect(byId.formation_master!.weaponSlotsLabel).toBe('5 兵刃槽');
    expect(byId.formation_master!.unlockHint).toContain('千灯阁');
    // 提灯人保底解锁，通关 3 阶 -> 最高可选 4 阶
    expect(byId.lantern_bearer!.unlocked).toBe(true);
    expect(byId.lantern_bearer!.maxSelectableLampRank).toBe(4);
    expect(byId.lantern_bearer!.weaponSlotsLabel).toBe('6 兵刃槽');

    // 焚书生已满通 10 阶 -> 上限封顶 10 阶且选中状态正确
    expect(byId.book_burner!.unlocked).toBe(true);
    expect(byId.book_burner!.isSelected).toBe(true);
    expect(byId.book_burner!.maxSelectableLampRank).toBe(10);
    expect(byId.book_burner!.signatureElementName).toBe('烬');

    // 雷公徒 4 兵刃槽
    expect(byId.thunder_disciple!.unlocked).toBe(true);
    expect(byId.thunder_disciple!.weaponSlotsLabel).toBe('4 兵刃槽');
    expect(byId.thunder_disciple!.maxSelectableLampRank).toBe(1);

    // 未解锁行者展示准确解锁提示
    expect(byId.frost_wanderer!.unlocked).toBe(false);
    expect(byId.frost_wanderer!.unlockHint).toContain('冻结');
    expect(byId.gambler!.unlocked).toBe(false);
  });

  it('clamps lamp ranks 1..10, derives modifiers directly from sim/meta LAMP_TIERS, and normalizes seeds', () => {
    expect(DEFAULT_LAMP_RANK_MODIFIERS).toHaveLength(10);
    expect(DEFAULT_LAMP_RANK_MODIFIERS[0]!.name).toBe('1阶 · 素纸初明');
    expect(DEFAULT_LAMP_RANK_MODIFIERS[9]!.name).toBe('10阶 · 墨海永夜');
    expect(clampLampRank(0)).toBe(1);
    expect(clampLampRank(15)).toBe(10);
    expect(clampLampRank(7, 4)).toBe(4);
    expect(clampLampRank(Number.NaN)).toBe(1);

    const cum4 = getCumulativeLampModifiers(4);
    expect(cum4.map((m) => m.rank)).toEqual([1, 2, 3, 4]);

    expect(normalizeSeedInput('   ')).toBeNull();
    expect(normalizeSeedInput('  INK-2026  ')).toBe('INK-2026');
    expect(normalizeSeedInput('a'.repeat(50))).toHaveLength(32);
  });

  it('computes run result metrics, burnout rate (<25% health threshold), sect resonances, and upgraded manuals', () => {
    const baseSummary: RunResultSummary = {
      victory: true,
      reachedNight: 20,
      walkerId: 'book_burner',
      lampRank: 4,
      seed: 'INK-8888',
      durationSeconds: 1625,
      totalCasts: 160,
      cardsDrawn: 200,
      cardsBurnedOut: 36, // 18.0% < 25% healthy
      highestSingleScore: 245800,
      totalKills: 1842,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
      ],
      weapons: [{ id: 'lantern_flame', tier: 3, cooldownRemaining: 0 }],
      manualLevels: { pair: 4, flush: 3, high_card: 1 },
      newUnlocks: [
        {
          kind: 'walker',
          id: 'gambler',
          name: '赌客',
          description: '活过第 20 夜解锁',
        },
      ],
    };

    const vm = computeRunMetricsView(baseSummary);
    expect(vm.outcomeStamp).toContain('破晓长明');
    expect(vm.nightProgressText).toBe('20 / 20 夜');
    expect(vm.durationText).toBe('27:05');
    expect(vm.avgCastsPerNightText).toBe('8.0 次/夜');
    expect(vm.burnoutRateText).toBe('18.0%');
    expect(vm.burnoutHealthy).toBe(true);
    expect(vm.highestSingleScoreText).toBe('245,800');
    expect(vm.totalKillsText).toBe('1,842');
    expect(vm.sectResonances[0]!.progressLabel).toBe('烬 3/5');
    // flush Lv.3 使同元素顺子按同源继承生效 Lv.3(承)，故共 3 本有效升级诀谱
    expect(vm.upgradedManuals).toHaveLength(3);
    expect(vm.upgradedManuals[0]).toMatchObject({ name: '对子', level: 4 });
    expect(vm.upgradedManuals[2]).toMatchObject({
      handType: 'straight_flush',
      name: '同元素顺子',
      level: 3,
      ownLevel: 1,
      inheritedFrom: 'flush',
    });

    // 燃尽率 >= 25% 标记偏高，陨落页签显示止步夜数
    const defeatVm = computeRunMetricsView({
      ...baseSummary,
      victory: false,
      reachedNight: 7,
      cardsDrawn: 100,
      cardsBurnedOut: 28,
    });
    expect(defeatVm.outcomeStamp).toContain('止步第 7 夜');
    expect(defeatVm.burnoutRateText).toBe('28.0%');
    expect(defeatVm.burnoutHealthy).toBe(false);
  });

  it('clamps accessibility & audio settings strictly into [0, 1] aligned to MetaSettings and provides full keybind cheatsheet', () => {
    const sanitized = sanitizeAccessibilitySettings({
      masterVolume: 1.8,
      sfxVolume: -0.5,
      bgmEnabled: false,
      graphicsQuality: 'medium',
      reduceScreenMotion: true,
      screenShakeScale: Number.NaN,
      showDamageNumbers: false,
    });

    expect(sanitized).toEqual({
      masterVolume: 1,
      sfxVolume: 0,
      bgmEnabled: false,
      graphicsQuality: 'medium',
      reduceScreenMotion: true,
      screenShakeScale: DEFAULT_ACCESSIBILITY_SETTINGS.screenShakeScale,
      showDamageNumbers: false,
    });

    expect(sanitizeAccessibilitySettings({ screenShakeScale: Infinity }).screenShakeScale).toBe(
      DEFAULT_ACCESSIBILITY_SETTINGS.screenShakeScale,
    );
    expect(
      sanitizeAccessibilitySettings({
        graphicsQuality: 'invalid' as unknown as 'high',
        reduceScreenMotion: 'yes' as unknown as boolean,
      }),
    ).toMatchObject({
      graphicsQuality: 'high',
      reduceScreenMotion: false,
    });
    expect(GRAPHICS_QUALITY_OPTIONS.map((o) => [o.value, o.label])).toEqual([
      ['high', '高'],
      ['medium', '中'],
      ['low', '低'],
    ]);

    expect(KEYBIND_CHEATSHEET.length).toBeGreaterThanOrEqual(6);
    expect(KEYBIND_CHEATSHEET.some((k) => k.keys.includes('Space'))).toBe(true);
    expect(KEYBIND_CHEATSHEET.some((k) => k.keys.includes('Tab'))).toBe(true);
    expect(KEYBIND_CHEATSHEET.some((k) => k.keys.includes('C'))).toBe(true);
    expect(KEYBIND_CHEATSHEET.some((k) => k.keys.includes('Esc'))).toBe(true);
  });

  it('computes at most 3 closest next-unlock goals, excludes unlocked/newUnlocks, and hides cleanly when all 14 unlocked', () => {
    const baseDefeat: RunResultSummary = {
      victory: false,
      reachedNight: 5,
      walkerId: 'lantern_bearer',
      lampRank: 1,
      seed: 'NEXT-GOALS-1',
      durationSeconds: 320,
      totalCasts: 36,
      cardsDrawn: 58,
      cardsBurnedOut: 5,
      highestSingleScore: 18_500,
      totalKills: 340,
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      manualLevels: { pair: 2 },
      newUnlocks: [],
      unlockedAchievementIds: [],
      lifetimeStats: { totalFrozenEnemies: 64, totalFusionsTriggered: 0, highestSingleScore: 18_500 },
      runAchievementProgress: {
        nightsCleared: 4,
        emberPrimaryCasts: 11,
        fusionsTriggered: 0,
        maxThunderChain: 3,
      },
    };

    const top3 = computeNextUnlockGoals(baseDefeat);
    expect(top3).toHaveLength(3);
    const ids = top3.map((g) => g.achievementId);
    expect(ids).toContain('ach_survive_night_5'); // 4/5 夜
    expect(top3.find((g) => g.achievementId === 'ach_survive_night_5')!.rewardTitle).toBe(
      '解锁 香炉 + 蜡印残帙',
    );
    expect(ids).toContain('ach_freeze_100_enemies'); // 64/100 跨局累计寒江客
    expect(ids).toContain('ach_cast_15_ember_hands'); // 11/15 烬法焚书生
    for (const g of top3) {
      expect(g.progressRatio).toBeGreaterThanOrEqual(0);
      expect(g.progressRatio).toBeLessThan(1);
      expect(g.rewardTitle).not.toMatch(/\b(ach_|walker|weapon|wick_)\b/i);
    }

    // 传入 maxItems = 2 严格限制 2 项；传入更大值亦严守上限 3 项
    expect(computeNextUnlockGoals(baseDefeat, 2)).toHaveLength(2);
    expect(computeNextUnlockGoals(baseDefeat, 10)).toHaveLength(3);

    // 本局刚解锁的成就（在 newUnlocks 中）绝不重复出现在下局冲刺列表
    const withNewUnlock = computeNextUnlockGoals({
      ...baseDefeat,
      newUnlocks: [
        {
          kind: 'achievement',
          id: 'ach_survive_night_5',
          name: '五更不灭',
          description: '单局存活并通过第 5 夜',
        },
      ],
    });
    expect(withNewUnlock.map((g) => g.achievementId)).not.toContain('ach_survive_night_5');

    // 全部 14 项成就均已解锁 -> 返回空数组
    const allUnlocked = computeNextUnlockGoals({
      ...baseDefeat,
      unlockedAchievementIds: ACHIEVEMENTS.map((a) => a.id),
    });
    expect(allUnlocked).toEqual([]);

    // 审计回归 [P1-1 & P1-2]：仅寒江客为 isCrossRun=true（一局十万墨与首次融合绝不挂跨局累计），且万卷成灰 9/12 提示精准写「再多满手燃尽 3 张」
    const singleAndBurnGoals = computeNextUnlockGoals({
      ...baseDefeat,
      cardsBurnedOut: 9,
      highestSingleScore: 72_000,
      lifetimeStats: { totalFrozenEnemies: 0, totalFusionsTriggered: 0, highestSingleScore: 72_000 },
      runAchievementProgress: { nightsCleared: 0, fusionsTriggered: 0 },
      unlockedAchievementIds: ACHIEVEMENTS.map((a) => a.id).filter(
        (id) =>
          id !== 'ach_burn_12_cards' &&
          id !== 'ach_score_100k' &&
          id !== 'ach_first_fusion',
      ),
    });
    const byAchId = Object.fromEntries(singleAndBurnGoals.map((g) => [g.achievementId, g]));
    expect(byAchId.ach_burn_12_cards!.remainingHint).toBe('单局再多满手燃尽 3 张即可解锁');
    expect(byAchId.ach_score_100k!.isCrossRun).toBe(false);
    expect(byAchId.ach_first_fusion!.isCrossRun).toBe(false);
    expect(top3.find((g) => g.achievementId === 'ach_freeze_100_enemies')!.isCrossRun).toBe(true);
  });

  it('builds T1-T4 weapon snapshots, owned Night Market items summary, and renders them cleanly in RunResultUI & HudUI Tab drawer', () => {
    const snapshots = buildWeaponBuildSnapshot([
      { id: 'talisman_dart', tier: 4, cooldownRemaining: 0 },
      { id: 'lantern_flame', tier: 2, cooldownRemaining: 0 },
    ]);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toMatchObject({
      id: 'talisman_dart',
      name: '符镖',
      tier: 4,
      accentColor: WEAPON_TIER_ACCENT_COLORS[4],
    });
    expect(snapshots[0]!.tooltipText).toContain('符镖 · T4');
    expect(snapshots[0]!.tooltipText).toContain('三连镖');
    expect(snapshots[1]!.accentColor).toBe(WEAPON_TIER_ACCENT_COLORS[2]);

    const summary: RunResultSummary = {
      victory: true,
      reachedNight: 20,
      walkerId: 'lantern_bearer',
      lampRank: 3,
      seed: 'INK-5CAT',
      durationSeconds: 1500,
      totalCasts: 165,
      cardsDrawn: 240,
      cardsBurnedOut: 16,
      highestSingleScore: 392400,
      totalKills: 2510,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'talisman_dart', tier: 4, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 3, cooldownRemaining: 0 },
      ],
      ownedItemIds: [
        'bamboo_sandals',
        'celestial_script_casket',
        'bamboo_sandals',
        'jade_dice',
      ],
      manualLevels: { two_pair: 4, full_house: 3 },
      newUnlocks: [],
    };

    const vm = computeRunMetricsView(summary);
    expect(vm.weaponSnapshots).toHaveLength(2);
    expect(vm.totalOwnedItemsCount).toBe(4);
    expect(vm.ownedItems.map((e) => e.itemId)).toEqual([
      'celestial_script_casket',
      'jade_dice',
      'bamboo_sandals',
    ]);
    expect(formatOwnedItemTooltip(vm.ownedItems[0]!)).toContain('天书金匣（绝品 · 唯一）');

    class MockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      children: MockEl[] = [];
      parent: MockEl | null = null;
      ownerDocument: MockDoc;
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
      constructor(doc: MockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: MockEl): MockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: MockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      listeners = new Map<string, Array<(e?: unknown) => void>>();
      addEventListener(type: string, fn: (e?: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      findAll(pred: (el: MockEl) => boolean): MockEl[] {
        const res: MockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }

    class MockDoc {
      defaultView = null;
      head: MockEl;
      private byId = new Map<string, MockEl>();
      constructor() {
        this.head = new MockEl(this, 'head');
      }
      getElementById(id: string): MockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): MockEl {
        const el = new MockEl(this, tag);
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

    const doc = new MockDoc();
    const resultRoot = new MockEl(doc, 'div');
    const resultUI = new RunResultUI();
    resultUI.mount(resultRoot as unknown as HTMLElement);
    try {
      resultUI.update(summary);
      const uiCss = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      const metaCss = doc.getElementById(META_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(uiCss).not.toMatch(/\d+(vw|vh)\b/i);
      expect(metaCss).not.toMatch(/\d+(vw|vh)\b/i);
      expect(uiCss).toContain('.iw-paper-panel .iw-weapon-tier-pill');
      expect(uiCss).toContain('.iw-paper-panel .iw-weapon-tier-pill.is-tier-4 .iw-weapon-tier-badge');
      expect(uiCss).toContain('.iw-paper-panel .iw-owned-item-pill');
      expect(metaCss).toContain('.iw-result-body');
      expect(metaCss).toContain('.iw-result-actions');
      // [P2-1 严审回归] 结算页 5 槽灯芯容器不设 overflowX:auto 裁切悬停卡，且 tooltip 向上展开不截断
      expect(metaCss).toContain('.iw-result-shell .iw-wick-tooltip');
      expect(metaCss).toContain('bottom: calc(100% + 8px);');
      const resultWickBar = resultRoot.findAll((e) => e.classList.contains('iw-wick-bar'))[0]!;
      let cur: MockEl | null = resultWickBar.parent;
      let sawVisibleMount = false;
      while (cur && !cur.classList.contains('iw-result-shell')) {
        expect(cur.style.overflowX).not.toBe('auto');
        if (cur.style.overflow === 'visible') {
          sawVisibleMount = true;
        }
        cur = cur.parent;
      }
      expect(sawVisibleMount).toBe(true);

      const wpPills = resultRoot.findAll((e) => e.classList.contains('iw-weapon-tier-pill'));
      expect(wpPills).toHaveLength(2);
      expect(wpPills[0]!.classList.contains('is-tier-4')).toBe(true);
      expect(wpPills[0]!.allText()).toContain('符镖');
      expect(wpPills[0]!.allText()).toContain('T4');
      expect(wpPills[0]!.title).toContain('三连镖');

      const ownedPills = resultRoot.findAll((e) => e.classList.contains('iw-owned-item-pill'));
      expect(ownedPills).toHaveLength(3);
      expect(ownedPills[0]!.classList.contains('is-legendary')).toBe(true);
      expect(ownedPills[0]!.textContent).toBe('天书金匣');
      expect(ownedPills[2]!.textContent).toBe('青竹草履 ×2');

      const resultText = resultRoot.allText();
      expect(resultText).toContain('已持夜市器物（4 件）');
      expect(resultText).not.toMatch(
        /\b(talisman_dart|lantern_flame|celestial_script_casket|bamboo_sandals|jade_dice|common|uncommon|rare|legendary)\b/i,
      );

      // 向后兼容：省略 ownedItemIds 时不渲染「已持夜市器物」区块
      resultUI.update({ ...summary, ownedItemIds: undefined });
      expect(resultRoot.findAll((e) => e.classList.contains('iw-owned-item-pill'))).toHaveLength(0);
      expect(resultRoot.allText()).not.toContain('已持夜市器物');
    } finally {
      resultUI.destroy();
    }

    // HudUI Tab 构筑抽屉同步支持可选 weapons 与 ownedItemIds 并随变更脏键刷新
    const hudRoot = new MockEl(doc, 'div');
    const hud = new HudUI();
    hud.mount(hudRoot as unknown as HTMLElement);
    hud.toggleBuildDrawer(true);
    try {
      hud.update({
        night: 12,
        remainingSeconds: 30,
        hp: 90,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 80,
        walkerId: 'lantern_bearer',
        wicks: summary.wicks,
        weapons: summary.weapons,
        ownedItemIds: summary.ownedItemIds,
        manualLevels: summary.manualLevels,
      });

      const drawer = hudRoot.findAll((e) => e.classList.contains('iw-build-drawer'))[0]!;
      expect(drawer.allText()).toContain('已装兵刃（2 / 6）');
      expect(drawer.allText()).toContain('已持夜市器物（4 件）');
      expect(drawer.findAll((e) => e.classList.contains('iw-weapon-tier-pill'))).toHaveLength(2);
      expect(drawer.findAll((e) => e.classList.contains('iw-owned-item-pill'))).toHaveLength(3);

      // 脏键校验：新增一件器物后即时刷新至 5 件
      hud.update({
        night: 12,
        remainingSeconds: 29,
        hp: 90,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 80,
        walkerId: 'lantern_bearer',
        wicks: summary.wicks,
        weapons: summary.weapons,
        ownedItemIds: [...summary.ownedItemIds!, 'jade_heart_pitcher'],
        manualLevels: summary.manualLevels,
      });
      expect(drawer.allText()).toContain('已持夜市器物（5 件）');
      expect(drawer.findAll((e) => e.classList.contains('iw-owned-item-pill'))).toHaveLength(4);
      expect(drawer.allText()).not.toMatch(
        /\b(talisman_dart|lantern_flame|celestial_script_casket|jade_heart_pitcher|common|uncommon|rare|legendary)\b/i,
      );

      // [P0-2 & P1-1 严审回归] HudUI 支持 maxInterestOverride=2，且 Tab 抽屉生效摸牌速度/手牌上限严格夹取至 200% / 12
      hud.update({
        night: 12,
        remainingSeconds: 28,
        hp: 90,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 200,
        maxInterestOverride: 2,
        walkerId: 'lantern_bearer',
        wicks: [
          { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        ],
        stats: { drawSpeed: 1.6, handLimit: 11 },
        weapons: summary.weapons,
        ownedItemIds: summary.ownedItemIds,
        manualLevels: summary.manualLevels,
      });
      const interestEl = hudRoot.findAll((e) => e.classList.contains('iw-interest-pill'))[0]!;
      expect(interestEl.textContent).toBe('下夜利息 +2');
      expect(interestEl.classList.contains('is-max')).toBe(true);
      expect(drawer.allText()).toContain('200% / 12');
      expect(drawer.allText()).not.toContain('213%');
      expect(drawer.allText()).not.toContain('/ 13');

      // [跨组 60Hz 性能回归] 开抽屉期间高频变更 kills 与 wick.stacks 时原地更新标题 textContent，零 replaceChildren DOM 重建
      const basePerfState = {
        night: 12,
        remainingSeconds: 27,
        hp: 90,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 200,
        maxInterestOverride: 0,
        kills: 10,
        walkerId: 'lantern_bearer' as WalkerId,
        wicks: [
          { id: 'wick_eternal_rime', sect: 'frost' as const, stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder' as const, stacks: 0 },
        ],
        stats: { drawSpeed: 1.6, handLimit: 11 },
        weapons: summary.weapons,
        ownedItemIds: summary.ownedItemIds,
        manualLevels: summary.manualLevels,
      };
      hud.update(basePerfState);
      // maxInterestOverride=0 时显示「本局无利息」且绝不误挂 is-max 金高亮
      expect(interestEl.textContent).toBe('本局无利息');
      expect(interestEl.classList.contains('is-max')).toBe(false);

      // 终夜（第 20 夜）不再误显示「下夜利息 +5」金色高亮，改为「终夜决战」
      hud.update({ ...basePerfState, night: 20, maxInterestOverride: undefined });
      expect(interestEl.textContent).toBe('终夜决战');
      expect(interestEl.title).toContain('无需留息');
      expect(interestEl.classList.contains('is-max')).toBe(false);
      // 切回普通第 12 夜供后续 60Hz 脏键回归继续验证
      hud.update(basePerfState);
      expect(interestEl.textContent).toBe('本局无利息');

      const firstSecBefore = drawer.children[0]!;
      const titleBefore = drawer.findAll((e) => e.classList.contains('iw-drawer-section-title'))[0]!;
      expect(titleBefore.textContent).toBe('行者 · 提灯人（斩墨 10）');

      const replaceSpy = vi.spyOn(drawer, 'replaceChildren');
      try {
        hud.update({
          ...basePerfState,
          remainingSeconds: 26.5,
          kills: 11,
          wicks: [
            { id: 'wick_eternal_rime', sect: 'frost', stacks: 3 },
            { id: 'wick_quick_draw', sect: 'thunder', stacks: 7 },
          ],
        });
        hud.update({
          ...basePerfState,
          remainingSeconds: 26,
          kills: 25,
          wicks: [
            { id: 'wick_eternal_rime', sect: 'frost', stacks: 9 },
            { id: 'wick_quick_draw', sect: 'thunder', stacks: 12 },
          ],
        });
        expect(replaceSpy).not.toHaveBeenCalled();
        expect(drawer.children[0]).toBe(firstSecBefore);
        expect(titleBefore.textContent).toBe('行者 · 提灯人（斩墨 25）');

        // 切换行者属于结构变更 -> 重建抽屉，且后续原地更新斩墨数使用新行者名称
        hud.update({
          ...basePerfState,
          walkerId: 'frost_wanderer',
          kills: 25,
        });
        expect(replaceSpy).toHaveBeenCalledTimes(1);
        const frostTitle = drawer.findAll((e) => e.classList.contains('iw-drawer-section-title'))[0]!;
        expect(frostTitle.textContent).toBe('行者 · 寒江客（斩墨 25）');

        hud.update({
          ...basePerfState,
          walkerId: 'frost_wanderer',
          kills: 28,
        });
        expect(replaceSpy).toHaveBeenCalledTimes(1);
        expect(frostTitle.textContent).toBe('行者 · 寒江客（斩墨 28）');

        // 关开抽屉期间击杀上涨，重开后同步最新斩墨数并恢复零重建原地更新
        hud.toggleBuildDrawer(false);
        hud.update({
          ...basePerfState,
          walkerId: 'frost_wanderer',
          kills: 40,
        });
        hud.toggleBuildDrawer(true);
        const reopenedTitle = drawer.findAll((e) => e.classList.contains('iw-drawer-section-title'))[0]!;
        expect(reopenedTitle.textContent).toBe('行者 · 寒江客（斩墨 40）');
        const rebuildCountAfterReopen = replaceSpy.mock.calls.length;
        hud.update({
          ...basePerfState,
          walkerId: 'frost_wanderer',
          kills: 41,
        });
        expect(replaceSpy).toHaveBeenCalledTimes(rebuildCountAfterReopen);
        expect(reopenedTitle.textContent).toBe('行者 · 寒江客（斩墨 41）');

        // 边界防御：undefined / 0 / NaN / 负数 / 小数均归一化为非负整数，且连续 NaN 不击穿脏值缓存
        hud.update({ ...basePerfState, walkerId: 'frost_wanderer', kills: 12.9 });
        expect(reopenedTitle.textContent).toBe('行者 · 寒江客（斩墨 12）');
        hud.update({ ...basePerfState, walkerId: 'frost_wanderer', kills: -3 });
        expect(reopenedTitle.textContent).toBe('行者 · 寒江客（斩墨 0）');
        hud.update({ ...basePerfState, walkerId: 'frost_wanderer', kills: Number.NaN });
        expect(reopenedTitle.textContent).toBe('行者 · 寒江客（斩墨 0）');
        let textWrites = 0;
        let currentText = reopenedTitle.textContent;
        Object.defineProperty(reopenedTitle, 'textContent', {
          configurable: true,
          get: () => currentText,
          set: (v: string) => {
            textWrites += 1;
            currentText = v;
          },
        });
        hud.update({ ...basePerfState, walkerId: 'frost_wanderer', kills: Number.NaN });
        hud.update({ ...basePerfState, walkerId: 'frost_wanderer', kills: undefined });
        expect(textWrites).toBe(0);
        expect(replaceSpy).toHaveBeenCalledTimes(rebuildCountAfterReopen);
      } finally {
        replaceSpy.mockRestore();
      }
    } finally {
      hud.destroy();
    }

    // WalkerSelectUI 支持可选 onOpenCodex 回调（向后兼容：传入时在顶栏渲染「墨烛图鉴」，未传时不渲染）
    let codexClicks = 0;
    const wsRootWithCodex = new MockEl(doc, 'div');
    const wsWithCodex = new WalkerSelectUI({
      onOpenCodex: () => {
        codexClicks += 1;
      },
      onOpenSettings: () => {},
    });
    wsWithCodex.mount(wsRootWithCodex as unknown as HTMLElement);
    try {
      const codexBtn = wsRootWithCodex.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent === '墨烛图鉴',
      )[0];
      expect(codexBtn).toBeDefined();
      const settingsBtn = wsRootWithCodex.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent === '设置',
      )[0];
      expect(settingsBtn).toBeDefined();
      codexBtn!.listeners.get('click')?.forEach((fn) => fn({ target: codexBtn }));
      expect(codexClicks).toBe(1);
    } finally {
      wsWithCodex.destroy();
    }

    const wsRootNoCodex = new MockEl(doc, 'div');
    const wsNoCodex = new WalkerSelectUI({ onOpenSettings: () => {} });
    wsNoCodex.mount(wsRootNoCodex as unknown as HTMLElement);
    try {
      const codexBtns = wsRootNoCodex.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent === '墨烛图鉴',
      );
      expect(codexBtns).toHaveLength(0);
    } finally {
      wsNoCodex.destroy();
    }

    // SettingsModalUI：画质三档（高/中/低）+ 减少屏幕震动开关（同步标注震屏强度被覆盖）+ 恢复默认设置
    const emittedSettings: ReturnType<typeof sanitizeAccessibilitySettings>[] = [];
    const settingsRoot = new MockEl(doc, 'div');
    const settingsModal = new SettingsModalUI(DEFAULT_ACCESSIBILITY_SETTINGS, {
      onChange: (next) => emittedSettings.push(next),
    });
    settingsModal.mount(settingsRoot as unknown as HTMLElement);
    try {
      settingsModal.open();
      const qualityBtns = settingsRoot.findAll((e) => e.classList.contains('iw-quality-seg-btn'));
      expect(qualityBtns.map((b) => b.textContent)).toEqual(['高', '中', '低']);
      expect(qualityBtns[0]!.classList.contains('is-active')).toBe(true);

      // 切换到「低」画质
      const lowBtn = qualityBtns[2]!;
      lowBtn.listeners.get('click')?.forEach((fn) => fn({ target: lowBtn }));
      expect(lowBtn.classList.contains('is-active')).toBe(true);
      expect(qualityBtns[0]!.classList.contains('is-active')).toBe(false);
      expect(settingsModal.getSettings().graphicsQuality).toBe('low');

      // 开启「减少屏幕震动」：立即同步标记震屏强度行为 .is-overridden 并切换提示文案
      const reduceBtn = settingsRoot.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.setting === 'reduceScreenMotion',
      )[0]!;
      expect(reduceBtn.textContent).toBe('已关闭');
      const shakeRow = settingsRoot.findAll(
        (e) => e.classList.contains('iw-setting-row') && e.dataset.setting === 'screenShakeScale',
      )[0]!;
      expect(shakeRow.classList.contains('is-overridden')).toBe(false);

      reduceBtn.listeners.get('click')?.forEach((fn) => fn({ target: reduceBtn }));
      expect(reduceBtn.textContent).toBe('已开启');
      expect(settingsModal.getSettings().reduceScreenMotion).toBe(true);
      expect(shakeRow.classList.contains('is-overridden')).toBe(true);
      expect(shakeRow.allText()).toContain('已被「减少屏幕震动」全面关闭');

      // 恢复默认设置
      const resetBtn = settingsRoot.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent === '恢复默认设置',
      )[0]!;
      resetBtn.listeners.get('click')?.forEach((fn) => fn({ target: resetBtn }));
      expect(settingsModal.getSettings()).toEqual(DEFAULT_ACCESSIBILITY_SETTINGS);
      expect(emittedSettings.length).toBeGreaterThanOrEqual(3);
    } finally {
      settingsModal.destroy();
    }

    // HudUI & ShopUI 可选 onOpenCodex + onOpenSettings 入口按钮（传入时渲染且可点击，未传时不渲染）
    let hudCodexClicks = 0;
    let hudSettingsClicks = 0;
    const hudSettingsRoot = new MockEl(doc, 'div');
    const hudWithSettings = new HudUI({
      onOpenCodex: () => {
        hudCodexClicks += 1;
      },
      onOpenSettings: () => {
        hudSettingsClicks += 1;
      },
    });
    hudWithSettings.mount(hudSettingsRoot as unknown as HTMLElement);
    try {
      const codexBtn = hudSettingsRoot.findAll((e) => e.classList.contains('iw-hud-codex-btn'))[0];
      expect(codexBtn).toBeDefined();
      expect(codexBtn!.textContent).toBe('图鉴');
      codexBtn!.listeners.get('click')?.forEach((fn) => fn({ target: codexBtn }));
      expect(hudCodexClicks).toBe(1);

      const btn = hudSettingsRoot.findAll((e) => e.classList.contains('iw-hud-settings-btn'))[0];
      expect(btn).toBeDefined();
      expect(btn!.textContent).toBe('设置');
      btn!.listeners.get('click')?.forEach((fn) => fn({ target: btn }));
      expect(hudSettingsClicks).toBe(1);
    } finally {
      hudWithSettings.destroy();
    }

    let shopCodexClicks = 0;
    let shopSettingsClicks = 0;
    const shopSettingsRoot = new MockEl(doc, 'div');
    const shopWithSettings = new ShopUI({
      onOpenCodex: () => {
        shopCodexClicks += 1;
      },
      onOpenSettings: () => {
        shopSettingsClicks += 1;
      },
    });
    shopWithSettings.mount(shopSettingsRoot as unknown as HTMLElement);
    try {
      const sp = createInitialShopPlayer('lantern_bearer', 60);
      const ss = openNightShop(1, sp, [], new SeededRng('shop-settings-btn'));
      shopWithSettings.update(ss, sp);
      const codexBtn = shopSettingsRoot.findAll((e) => e.classList.contains('iw-shop-codex-btn'))[0];
      expect(codexBtn).toBeDefined();
      expect(codexBtn!.textContent).toBe('图鉴 [C]');
      codexBtn!.listeners.get('click')?.forEach((fn) => fn({ target: codexBtn }));
      expect(shopCodexClicks).toBe(1);

      const btn = shopSettingsRoot.findAll((e) => e.classList.contains('iw-shop-settings-btn'))[0];
      expect(btn).toBeDefined();
      expect(btn!.textContent).toBe('设置 [Esc]');
      btn!.listeners.get('click')?.forEach((fn) => fn({ target: btn }));
      expect(shopSettingsClicks).toBe(1);
    } finally {
      shopWithSettings.destroy();
    }

    // RunResultUI：下局可冲刺解锁卡渲染（<=3项、跨局累计标、scaleX进度条、点击图鉴跳转、全解锁时自动隐藏，且缺省时安全读取 localStorage）
    const persistedSave = {
      ...createDefaultMetaSave(),
      unlockedAchievements: ['ach_first_fusion'],
      lifetimeStats: {
        ...createDefaultMetaSave().lifetimeStats,
        totalFrozenEnemies: 72,
      },
    };
    const fakeStore = new Map<string, string>([[META_SAVE_KEY, JSON.stringify(persistedSave)]]);
    const prevDefaultView = doc.defaultView;
    (doc as unknown as { defaultView: unknown }).defaultView = {
      localStorage: {
        getItem: (k: string) => fakeStore.get(k) ?? null,
        setItem: (k: string, v: string) => fakeStore.set(k, v),
        removeItem: (k: string) => fakeStore.delete(k),
      },
    };
    let resultCodexTab: string | undefined;
    const resultGoalsRoot = new MockEl(doc, 'div');
    const resultGoalsUI = new RunResultUI({
      onOpenCodex: (tab) => {
        resultCodexTab = tab;
      },
    });
    resultGoalsUI.mount(resultGoalsRoot as unknown as HTMLElement);
    try {
      resultGoalsUI.update({
        victory: false,
        reachedNight: 5,
        walkerId: 'lantern_bearer',
        lampRank: 1,
        seed: 'RESULT-NEXT-GOALS',
        durationSeconds: 310,
        totalCasts: 34,
        cardsDrawn: 56,
        cardsBurnedOut: 5,
        highestSingleScore: 22_000,
        totalKills: 310,
        wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
        weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
        manualLevels: { pair: 2 },
        newUnlocks: [],
      });
      const goalItems = resultGoalsRoot.findAll((e) => e.classList.contains('iw-next-goal-item'));
      expect(goalItems.length).toBeGreaterThanOrEqual(2);
      expect(goalItems.length).toBeLessThanOrEqual(3);
      const goalsText = resultGoalsRoot.findAll((e) => e.classList.contains('iw-next-goals-card'))[0]!.allText();
      expect(goalsText).toContain('寒江客');
      expect(goalsText).toContain('72 / 100');
      expect(goalsText).not.toContain('二气相合'); // 已在 localStorage 解锁，绝不重复展示

      const linkBtn = resultGoalsRoot.findAll((e) => e.classList.contains('iw-next-goals-codex-btn'))[0]!;
      linkBtn.listeners.get('click')?.forEach((fn) => fn({ target: linkBtn }));
      expect(resultCodexTab).toBe('achievements');

      // 全部 14 项已解锁 -> 卡片隐藏不渲染
      resultGoalsUI.update({
        victory: true,
        reachedNight: 20,
        walkerId: 'lantern_bearer',
        lampRank: 10,
        seed: 'ALL-DONE',
        durationSeconds: 1500,
        totalCasts: 150,
        cardsDrawn: 200,
        cardsBurnedOut: 12,
        highestSingleScore: 250_000,
        totalKills: 2200,
        wicks: [],
        weapons: [],
        manualLevels: {},
        newUnlocks: [],
        unlockedAchievementIds: ACHIEVEMENTS.map((a) => a.id),
      });
      expect(resultGoalsRoot.findAll((e) => e.classList.contains('iw-next-goals-card'))).toHaveLength(0);
    } finally {
      resultGoalsUI.destroy();
      (doc as unknown as { defaultView: unknown }).defaultView = prevDefaultView;
    }

    // Starter Deck 视图模型 + WalkerSelectUI 牌组切换（锁定提示 / 解锁切换透传 starterDeckId / 每日模式固定素纸）+ RunResultUI kind:'deck' 标签
    const lockedDeckCards = buildStarterDeckSelectCards(new Set(['standard_40']), 'wax_sealed_32');
    expect(lockedDeckCards).toHaveLength(2);
    expect(lockedDeckCards[0]).toMatchObject({
      unlocked: true,
      isSelected: true,
      summaryChip: '40 张 · 1–10 点',
    });
    expect(lockedDeckCards[1]).toMatchObject({
      unlocked: false,
      isSelected: false,
      summaryChip: '32 张 · 1–8 点 · 6 蜡封',
    });

    const unlockedDeckCards = buildStarterDeckSelectCards(
      new Set(['standard_40', 'wax_sealed_32']),
      'wax_sealed_32',
    );
    expect(unlockedDeckCards[0]).toMatchObject({ unlocked: true, isSelected: false });
    expect(unlockedDeckCards[1]).toMatchObject({
      unlocked: true,
      isSelected: true,
      summaryChip: '32 张 · 1–8 点 · 6 蜡封',
    });

    const startedPayloads: Array<{ mode: string; starterDeckId?: string }> = [];
    const walkerDeckRoot = new MockEl(doc, 'div');
    const walkerDeckUI = new WalkerSelectUI({
      onStartRun: (payload) => {
        startedPayloads.push({ mode: payload.mode, starterDeckId: payload.starterDeckId });
      },
    });
    walkerDeckUI.mount(walkerDeckRoot as unknown as HTMLElement);
    try {
      // 1) 未解锁蜡印残帙：禁用卡片 + 清晰显示五更不灭解锁提示，出发时保持 standard_40
      walkerDeckUI.update({
        unlockedWalkerIds: new Set<WalkerId>(['lantern_bearer']),
        unlockedDeckIds: new Set(['standard_40']),
        highestClearedLampByWalker: {},
        initialDeckId: 'wax_sealed_32',
      });
      const lockedButtons = walkerDeckRoot.findAll((e) => e.classList.contains('iw-deck-card'));
      expect(lockedButtons).toHaveLength(2);
      expect(lockedButtons[1]!.classList.contains('is-locked')).toBe(true);
      expect(lockedButtons[1]!.allText()).toContain('五更不灭');

      const startBtnLocked = walkerDeckRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      startBtnLocked.listeners.get('click')?.forEach((fn) => fn({ target: startBtnLocked }));
      expect(startedPayloads.at(-1)).toEqual({ mode: 'standard', starterDeckId: 'standard_40' });

      // 2) 解锁蜡印残帙并点击选中：按钮高亮、CTA 带上「蜡印残帙」、onStartRun 精准回传 wax_sealed_32
      walkerDeckUI.update({
        unlockedWalkerIds: new Set<WalkerId>(['lantern_bearer']),
        unlockedDeckIds: new Set(['standard_40', 'wax_sealed_32']),
        highestClearedLampByWalker: {},
        initialDeckId: 'standard_40',
      });
      const unlockedButtons = walkerDeckRoot.findAll((e) => e.classList.contains('iw-deck-card'));
      unlockedButtons[1]!.listeners.get('click')?.forEach((fn) => fn({ target: unlockedButtons[1] }));
      const startBtnWax = walkerDeckRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      expect(startBtnWax.textContent).toContain('蜡印残帙');
      startBtnWax.listeners.get('click')?.forEach((fn) => fn({ target: startBtnWax }));
      expect(startedPayloads.at(-1)).toEqual({ mode: 'standard', starterDeckId: 'wax_sealed_32' });

      // 3) 切到每日挑战模式（固定未解锁行者「赌客」）：隐藏自选牌组网格、仅左侧赌客亮 is-daily-featured（非 is-locked）、其余 5 位暗化 is-daily-inactive，并固定素纸全帙启程
      walkerDeckUI.update({
        unlockedWalkerIds: new Set<WalkerId>(['lantern_bearer']),
        unlockedDeckIds: new Set(['standard_40', 'wax_sealed_32']),
        highestClearedLampByWalker: {},
        initialDeckId: 'wax_sealed_32',
        dailyChallenge: {
          dateUtc: '2026-12-01',
          seed: '20261201',
          walkerId: 'gambler',
          lampRank: 2,
          blessedWickId: 'wick_remnant_ember',
          anomalyTitle: '琉璃夜会',
          anomalyDescription: '开局四张琉璃',
          attemptedToday: false,
          clearedToday: false,
          firstRunScore: null,
          bestScore: null,
        },
      });
      const dailyTabBtn = walkerDeckRoot.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.includes('每日挑战'),
      )[0]!;
      dailyTabBtn.listeners.get('click')?.forEach((fn) => fn({ target: dailyTabBtn }));
      expect(walkerDeckRoot.findAll((e) => e.classList.contains('iw-deck-card'))).toHaveLength(0);
      const dailyWalkerCards = walkerDeckRoot.findAll((e) => e.classList.contains('iw-walker-card'));
      expect(dailyWalkerCards).toHaveLength(7);
      const featuredCards = dailyWalkerCards.filter((c) => c.classList.contains('is-daily-featured'));
      const inactiveCards = dailyWalkerCards.filter((c) => c.classList.contains('is-daily-inactive'));
      expect(featuredCards).toHaveLength(1);
      expect(inactiveCards).toHaveLength(6);
      expect(featuredCards[0]!.classList.contains('is-locked')).toBe(false);
      expect(featuredCards[0]!.allText()).toContain('赌客');
      expect(featuredCards[0]!.allText()).toContain('今日每日挑战限免出战');
      const startBtnDaily = walkerDeckRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      startBtnDaily.listeners.get('click')?.forEach((fn) => fn({ target: startBtnDaily }));
      expect(startedPayloads.at(-1)).toEqual({ mode: 'daily', starterDeckId: 'standard_40' });

      // CSS 防串扰与结算灯芯满宽守卫：起始牌组样式严限 .iw-walker-shell 内（绝不污染 ShopUI 40 张牌组网格），结算 5 槽拉满 100% 防截字
      const metaCss = doc.getElementById(META_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(metaCss).toContain('.iw-walker-shell .iw-deck-grid');
      expect(metaCss).not.toMatch(/(^|\n)\.iw-deck-grid\s*\{/);
      expect(metaCss).toContain('.iw-result-shell .iw-wick-row');
      expect(metaCss).not.toMatch(/\d+(vw|vh)\b/i);
    } finally {
      walkerDeckUI.destroy();
    }

    // RunResultUI：验证 kind:'deck' 解锁条目渲染为「新起始牌组解锁」且无英文枚举泄漏
    const deckUnlockRoot = new MockEl(doc, 'div');
    const deckUnlockUI = new RunResultUI();
    deckUnlockUI.mount(deckUnlockRoot as unknown as HTMLElement);
    try {
      deckUnlockUI.update({
        victory: false,
        reachedNight: 6,
        walkerId: 'lantern_bearer',
        lampRank: 1,
        seed: 'DECK-UNLOCK',
        durationSeconds: 360,
        totalCasts: 40,
        cardsDrawn: 64,
        cardsBurnedOut: 4,
        highestSingleScore: 15_000,
        totalKills: 350,
        wicks: [],
        weapons: [],
        manualLevels: {},
        newUnlocks: [
          {
            kind: 'deck',
            id: 'wax_sealed_32',
            name: '蜡印残帙',
            description: '32 张短卷 · 开局自带 6 枚四色蜡封',
          },
        ],
      });
      const text = deckUnlockRoot.allText();
      expect(text).toContain('新起始牌组解锁');
      expect(text).toContain('蜡印残帙');
      expect(text).not.toContain('wax_sealed_32');
    } finally {
      deckUnlockUI.destroy();
    }

    // 本局复盘诊断（RunResultUI 败局/胜局复盘块）+ 战中 [Tab] 抽屉构筑短标与灯芯顺位速查
    const makeDiagSummary = (overrides: Partial<RunResultSummary> = {}): RunResultSummary => ({
      victory: false,
      reachedNight: 4,
      walkerId: 'lantern_bearer',
      lampRank: 1,
      seed: 'DIAG-N25',
      durationSeconds: 240,
      totalCasts: 36,
      cardsDrawn: 60,
      cardsBurnedOut: 6,
      highestSingleScore: 3_600,
      totalKills: 220,
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 1, cooldownRemaining: 0 },
      ],
      manualLevels: { flush: 2 },
      newUnlocks: [],
      ...overrides,
    });

    const diagResultRoot = new MockEl(doc, 'div');
    const diagResultUI = new RunResultUI();
    diagResultUI.mount(diagResultRoot as unknown as HTMLElement);
    try {
      diagResultUI.update(
        makeDiagSummary({
          reachedNight: 4,
          totalCasts: 60,
          highestSingleScore: 680,
          wicks: [
            { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
            { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          ],
        }),
      );
      const defeatDiag = diagResultRoot.findAll((e) => e.classList.contains('iw-result-diagnosis'));
      expect(defeatDiag).toHaveLength(1);
      expect(defeatDiag[0]!.classList.contains('is-victory')).toBe(false);
      expect(defeatDiag[0]!.allText()).toContain('本局复盘 · 下局突破建议');
      expect(defeatDiag[0]!.findAll((e) => e.classList.contains('iw-result-diag-item'))).toHaveLength(2);
      expect(defeatDiag[0]!.allText()).not.toContain('wick_order');
      expect(defeatDiag[0]!.allText()).not.toContain('mash_tempo');

      diagResultUI.update(
        makeDiagSummary({ victory: true, reachedNight: 20, highestSingleScore: 92_000 }),
      );
      const victoryDiag = diagResultRoot.findAll((e) => e.classList.contains('iw-result-diagnosis'));
      expect(victoryDiag).toHaveLength(1);
      expect(victoryDiag[0]!.classList.contains('is-victory')).toBe(true);
      expect(victoryDiag[0]!.allText()).toContain('本局构筑评语');

      // [P1-1 严审回归] 携带燃灰窑且燃尽占比 >= 25% 时，指标卡不亮黄字且不提示「建议配燃灰窑」；totalCasts=NaN 不泄漏到 DOM
      diagResultUI.update(
        makeDiagSummary({
          cardsDrawn: 40,
          cardsBurnedOut: 16,
          totalCasts: Number.NaN,
          wicks: [
            { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
            { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
          ],
        }),
      );
      const ashResultText = diagResultRoot.allText();
      expect(ashResultText).toContain('主动燃尽流（已配燃尽灯芯）');
      expect(ashResultText).not.toContain('偏高（建议加快出牌或配燃灰窑）');
      expect(ashResultText).not.toContain('NaN');
      expect(diagResultRoot.findAll((e) => e.classList.contains('is-warn'))).toHaveLength(0);

      const metaCss = doc.getElementById(META_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(metaCss).toContain('.iw-result-shell .iw-result-diagnosis');
      expect(metaCss).not.toMatch(/\d+(vw|vh)\b/i);
    } finally {
      diagResultUI.destroy();
    }

    const diagHudRoot = new MockEl(doc, 'div');
    const diagHudUI = new HudUI();
    diagHudUI.mount(diagHudRoot as unknown as HTMLElement);
    diagHudUI.toggleBuildDrawer(true);
    try {
      diagHudUI.update({
        night: 4,
        remainingSeconds: 38,
        hp: 80,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 32,
        walkerId: 'lantern_bearer',
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      });
      const drawerEl = diagHudRoot.findAll((e) => e.classList.contains('iw-build-drawer'))[0]!;
      expect(drawerEl.allText()).toContain('灯芯触发顺序（左 → 右 · 霜门推同素）');
      const tipNodes = drawerEl.findAll((e) => e.classList.contains('iw-drawer-order-tip'));
      expect(tipNodes).toHaveLength(1);
      expect(tipNodes[0]!.textContent).toContain('夜市可调序');
      expect(tipNodes[0]!.textContent).toContain('将「冰裂」(+倍)移至「断桥雪」(×倍)左侧');

      // [P2-3 严审回归] 终夜（第 20/20 夜）抽屉脏键失效并切为无误导措辞（不再说「夜市可调序」）
      diagHudUI.update({
        night: 20,
        maxNights: 20,
        remainingSeconds: 38,
        hp: 80,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 32,
        walkerId: 'lantern_bearer',
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      });
      const finalNightTips = drawerEl.findAll((e) => e.classList.contains('iw-drawer-order-tip'));
      expect(finalNightTips).toHaveLength(1);
      expect(finalNightTips[0]!.textContent).toContain('下局可调序');
      expect(finalNightTips[0]!.textContent).not.toContain('夜市可调序');

      // 调正顺序后：抽屉脏键失效并自动隐藏顺位提示
      diagHudUI.update({
        night: 4,
        remainingSeconds: 35,
        hp: 80,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 32,
        walkerId: 'lantern_bearer',
        wicks: [
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        ],
      });
      expect(drawerEl.findAll((e) => e.classList.contains('iw-drawer-order-tip'))).toHaveLength(0);

      // 跨阶段（断桥雪 + 余烬）不误报
      diagHudUI.update({
        night: 4,
        remainingSeconds: 32,
        hp: 80,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 32,
        walkerId: 'lantern_bearer',
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        ],
      });
      expect(drawerEl.findAll((e) => e.classList.contains('iw-drawer-order-tip'))).toHaveLength(0);
    } finally {
      diagHudUI.destroy();
    }
  });

  it('computes high-signal run diagnosis tips for defeat and victory with burnout-build exemptions and NaN guards', () => {
    const makeSummary = (overrides: Partial<RunResultSummary> = {}): RunResultSummary => ({
      victory: false,
      reachedNight: 4,
      walkerId: 'lantern_bearer',
      lampRank: 1,
      seed: 'DIAG-N25',
      durationSeconds: 240,
      totalCasts: 36,
      cardsDrawn: 60,
      cardsBurnedOut: 6,
      highestSingleScore: 3_600,
      totalKills: 220,
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 1, cooldownRemaining: 0 },
      ],
      manualLevels: { flush: 2 },
      newUnlocks: [],
      ...overrides,
    });

    // 1) 同阶段逆序（断桥雪 ×倍 在 冰裂 +倍 左侧）优先检出灯芯顺位；正序与跨阶段不误报
    const invTips = computeRunDiagnosisTips(
      makeSummary({
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      }),
    );
    expect(invTips).toHaveLength(1);
    expect(invTips[0]).toMatchObject({ kind: 'wick_order', badge: '灯芯顺位' });
    expect(invTips[0]!.text).toContain('将「冰裂」(+倍)移至「断桥雪」(×倍)左侧');
    expect(invTips[0]!.text).toContain('一键优化');

    // 混合灯芯（燃灰窑 +/×倍）在断桥雪右侧：复盘文案复用精准档位标签「(+/×倍)」，绝不误写为「(+倍)」
    const hybridInvTips = computeRunDiagnosisTips(
      makeSummary({
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        ],
      }),
      3,
    );
    expect(hybridInvTips.some((t) => t.kind === 'wick_order')).toBe(true);
    expect(hybridInvTips[0]!.text).toContain('「燃灰窑」(+/×倍)');
    expect(hybridInvTips[0]!.text).not.toContain('「燃灰窑」(+倍)');

    // 已正序 + 其余指标健康：败局零瞎编、返回空数组
    expect(computeRunDiagnosisTips(makeSummary())).toEqual([]);

    // 跨阶段（总分结算 ×倍 + 逐牌计分 +倍）：不误报 wick_order
    const crossPhaseTips = computeRunDiagnosisTips(
      makeSummary({
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        ],
      }),
      4,
    );
    expect(crossPhaseTips.some((t) => t.kind === 'wick_order')).toBe(false);
    expect(crossPhaseTips.some((t) => t.kind === 'sect_resonance')).toBe(true);

    // 2) [P1-2 严审回归] 第 2 夜仅进过 1 次夜市：1 枚灯芯严格合规不误报，0 枚才报；第 3 夜 <2 枚报，但单槽「空壳灯」豁免；「百家灯」豁免未凑共鸣
    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 2,
          durationSeconds: 85,
          totalCasts: 14,
          wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
        }),
      ).some((t) => t.kind === 'wick_count'),
    ).toBe(false);

    const n2ZeroWick = computeRunDiagnosisTips(
      makeSummary({
        reachedNight: 2,
        durationSeconds: 85,
        totalCasts: 14,
        wicks: [],
      }),
    );
    expect(n2ZeroWick[0]?.kind).toBe('wick_count');
    expect(n2ZeroWick[0]?.text).toContain('尚未装备灯芯（0/5）');

    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 3,
          wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
        }),
      )[0]?.kind,
    ).toBe('wick_count');

    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 4,
          wicks: [{ id: 'wick_hollow_lantern', sect: 'shadow', stacks: 0 }],
        }),
      ).some((t) => t.kind === 'wick_count'),
    ).toBe(false);

    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 5,
          wicks: [
            { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
            { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
            { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
            { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
          ],
        }),
      ).some((t) => t.kind === 'sect_resonance'),
    ).toBe(false);

    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 4,
          totalCasts: 64,
          highestSingleScore: 700,
        }),
      )[0]?.kind,
    ).toBe('mash_tempo');

    const burnoutTips = computeRunDiagnosisTips(
      makeSummary({
        cardsDrawn: 40,
        cardsBurnedOut: 14,
      }),
    );
    expect(burnoutTips[0]?.kind).toBe('burnout');
    // [P2-2] 不硬编码「8 张」或「最左端」
    expect(burnoutTips[0]?.text).not.toContain('8 张');
    expect(burnoutTips[0]?.text).not.toContain('最左端');

    // 装备燃灰窑或红莲灯芯时主动吃燃尽，不误报「满手燃尽」
    expect(
      computeRunDiagnosisTips(
        makeSummary({
          cardsDrawn: 40,
          cardsBurnedOut: 16,
          wicks: [
            { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
            { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
          ],
        }),
      ).some((t) => t.kind === 'burnout'),
    ).toBe(false);
    expect(
      computeRunDiagnosisTips(
        makeSummary({
          cardsDrawn: 40,
          cardsBurnedOut: 16,
          wicks: [
            { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
            { id: 'wick_crimson_lotus', sect: 'ember', stacks: 8 },
          ],
        }),
      ).some((t) => t.kind === 'burnout'),
    ).toBe(false);

    // [P1-3 严审回归] 第 2 夜开局第 10 秒阵亡（总计 55s 打 8 次 = 6.5 次/45s 夜）不误报「出牌偏少」；打满 3 夜仅 9 次才报
    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 2,
          durationSeconds: 55,
          totalCasts: 8,
        }),
      ).some((t) => t.kind === 'low_casts'),
    ).toBe(false);
    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 3,
          durationSeconds: 150,
          totalCasts: 9,
        }),
      )[0]?.kind,
    ).toBe('low_casts');

    const oneWeaponTip = computeRunDiagnosisTips(
      makeSummary({
        reachedNight: 3,
        weapons: [{ id: 'talisman_dart', tier: 1, cooldownRemaining: 0 }],
      }),
    );
    expect(oneWeaponTip[0]?.kind).toBe('weapons');
    expect(oneWeaponTip[0]?.text).toContain('仅持单把 T1 兵刃');

    const zeroWeaponTip = computeRunDiagnosisTips(
      makeSummary({
        reachedNight: 3,
        weapons: [],
      }),
    );
    expect(zeroWeaponTip[0]?.kind).toBe('weapons');
    expect(zeroWeaponTip[0]?.text).toContain('尚未装备兵刃');

    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 4,
          manualLevels: {},
        }),
      )[0]?.kind,
    ).toBe('manuals');

    expect(
      computeRunDiagnosisTips(
        makeSummary({
          reachedNight: 1,
          totalCasts: 6,
          cardsDrawn: 14,
          cardsBurnedOut: 1,
          highestSingleScore: 420,
          wicks: [],
          weapons: [{ id: 'talisman_dart', tier: 1, cooldownRemaining: 0 }],
          manualLevels: {},
        }),
      )[0]?.kind,
    ).toBe('night1_basics');

    // 3) 最多 2 条上限 + NaN/Infinity 防护不泄漏
    const cappedTips = computeRunDiagnosisTips(
      makeSummary({
        reachedNight: 4,
        totalCasts: 64,
        cardsDrawn: 40,
        cardsBurnedOut: 16,
        highestSingleScore: 500,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
        weapons: [{ id: 'talisman_dart', tier: 1, cooldownRemaining: 0 }],
        manualLevels: {},
      }),
    );
    expect(cappedTips).toHaveLength(2);
    expect(cappedTips.map((t) => t.kind)).toEqual(['wick_order', 'mash_tempo']);

    const nanMetrics = computeRunMetricsView(
      makeSummary({
        reachedNight: Number.NaN,
        totalCasts: Number.NaN,
        cardsDrawn: Number.POSITIVE_INFINITY,
        cardsBurnedOut: -5,
        highestSingleScore: Number.NaN,
        totalKills: Number.NaN,
      }),
    );
    expect(nanMetrics.outcomeStamp).not.toContain('NaN');
    expect(nanMetrics.totalCastsText).toBe('0 次');
    expect(nanMetrics.avgCastsPerNightText).not.toContain('NaN');
    expect(nanMetrics.burnoutRateText).not.toContain('NaN');
    expect(nanMetrics.highestSingleScoreText).not.toContain('NaN');
    expect(nanMetrics.totalKillsText).not.toContain('NaN');
    expect(nanMetrics.diagnosisTips.every((t) => !t.text.includes('NaN'))).toBe(true);

    // 4) 胜局：区分标准 / 10 阶满灯 / 每日挑战，且仅在终局仍存在同阶段逆序时附带 1 条「顺位进阶」
    const victoryClean = computeRunDiagnosisTips(
      makeSummary({ victory: true, reachedNight: 20, highestSingleScore: 88_000 }),
    );
    expect(victoryClean).toHaveLength(1);
    expect(victoryClean[0]).toMatchObject({ kind: 'victory', badge: '本局制胜构筑' });
    expect(victoryClean[0]!.text).toContain('霜门推同素');
    expect(victoryClean[0]!.text).toContain('冲刺更高灯阶');

    const victoryMaxLamp = computeRunDiagnosisTips(
      makeSummary({ victory: true, lampRank: 10, reachedNight: 20, highestSingleScore: 188_000 }),
    );
    expect(victoryMaxLamp[0]!.text).toContain('征服最高 10 阶');
    expect(victoryMaxLamp[0]!.text).not.toContain('冲刺更高灯阶');

    const victoryDaily = computeRunDiagnosisTips(
      makeSummary({
        victory: true,
        isDailyChallenge: true,
        lampRank: 2,
        reachedNight: 20,
        highestSingleScore: 120_000,
      }),
    );
    expect(victoryDaily[0]!.text).toContain('通关今日每日挑战');

    const victoryWithOrder = computeRunDiagnosisTips(
      makeSummary({
        victory: true,
        reachedNight: 20,
        highestSingleScore: 88_000,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      }),
    );
    expect(victoryWithOrder.map((t) => t.kind)).toEqual(['victory', 'wick_order']);
    expect(victoryWithOrder[1]!.badge).toBe('顺位进阶');
  });

  it('斗场新玩家体检 #5c：首通 9 项新解锁默认折叠至前 4 项保核心战绩在折线内、支持一键展开收起与溢出滚动引导', () => {
    class ResEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      scrollTop = 0;
      scrollHeight = 400;
      clientHeight = 400;
      children: ResEl[] = [];
      parent: ResEl | null = null;
      ownerDocument: ResDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      listeners = new Map<string, Array<() => void>>();
      classList = {
        add: (...cls: string[]) => {
          const s = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) s.add(c);
          this._className = [...s].join(' ');
        },
        remove: (...cls: string[]) => {
          const s = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) s.delete(c);
          this._className = [...s].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const s = new Set(this._className.split(/\s+/).filter(Boolean));
          const next = force ?? !s.has(c);
          if (next) s.add(c);
          else s.delete(c);
          this._className = [...s].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: ResDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: ResEl): ResEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: ResEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: ResEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      removeEventListener(type: string, fn: () => void): void {
        this.listeners.set(
          type,
          (this.listeners.get(type) ?? []).filter((f) => f !== fn),
        );
      }
      dispatch(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn();
      }
      findAll(pred: (el: ResEl) => boolean): ResEl[] {
        const out: ResEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class ResDoc {
      defaultView = {
        requestAnimationFrame: (cb: () => void) => {
          cb();
          return 1;
        },
        cancelAnimationFrame: () => undefined,
      };
      head: ResEl;
      private byId = new Map<string, ResEl>();
      constructor() {
        this.head = new ResEl(this, 'head');
      }
      getElementById(id: string): ResEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ResEl {
        const el = new ResEl(this, tag);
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

    const resDoc = new ResDoc();
    const resRoot = new ResEl(resDoc, 'div');
    const ui = new RunResultUI();
    ui.mount(resRoot as unknown as HTMLElement);
    try {
      const nineUnlocks = Array.from({ length: 9 }, (_, i) => ({
        kind: (i % 2 === 0 ? 'achievement' : 'wick') as 'achievement' | 'wick',
        id: `u_${i}`,
        name: `首通收获${i + 1}`,
        description: `首通奖励说明 ${i + 1}`,
      }));
      ui.update({
        victory: true,
        reachedNight: 20,
        durationSeconds: 980,
        lampRank: 1,
        walkerId: 'lantern_bearer',
        seed: 'first-clear-9-unlocks',
        isDailyChallenge: false,
        totalCasts: 320,
        cardsDrawn: 1200,
        cardsBurnedOut: 12,
        highestSingleScore: 145_000,
        totalKills: 1850,
        wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
        weapons: [{ id: 'talisman_dart', tier: 3, cooldownRemaining: 0 }],
        manualLevels: {
          high_card: 1,
          pair: 4,
          two_pair: 2,
          three_of_a_kind: 1,
          flush: 3,
          straight: 1,
          full_house: 1,
          four_of_a_kind: 1,
          straight_flush: 1,
          five_of_a_kind: 1,
        },
        newUnlocks: nineUnlocks,
        unlockedAchievementIds: [],
        lifetimeStats: createDefaultMetaSave().lifetimeStats,
      });

      // 默认折叠至前 4 项，不将下方 6 格核心战绩挤出 720p 首屏
      expect(resRoot.findAll((el) => el.classList.contains('iw-unlock-item'))).toHaveLength(4);
      const toggleBtn = resRoot.findAll((el) => el.classList.contains('iw-unlock-toggle-btn'))[0]!;
      expect(toggleBtn.textContent).toBe('展开全部 9 项 ▾');

      // 点击展开至全部 9 项，再点击收起回前 4 项
      toggleBtn.dispatch('click');
      expect(resRoot.findAll((el) => el.classList.contains('iw-unlock-item'))).toHaveLength(9);
      expect(toggleBtn.textContent).toBe('收起至前 4 项 ▴');
      toggleBtn.dispatch('click');
      expect(resRoot.findAll((el) => el.classList.contains('iw-unlock-item'))).toHaveLength(4);

      // 主体溢出时显现滚动引导按钮，点击下滑，滚到底部自动隐藏
      const bodyEl = resRoot.findAll((el) => el.classList.contains('iw-result-body'))[0]!;
      const scrollHint = resRoot.findAll((el) => el.classList.contains('iw-result-scroll-hint'))[0]!;
      bodyEl.clientHeight = 476;
      bodyEl.scrollHeight = 820;
      bodyEl.scrollTop = 0;
      bodyEl.dispatch('scroll');
      expect(scrollHint.classList.contains('is-visible')).toBe(true);
      expect(scrollHint.style.display).toBe('flex');

      scrollHint.dispatch('click');
      expect(bodyEl.scrollTop).toBeGreaterThan(0);

      bodyEl.scrollTop = 344;
      bodyEl.dispatch('scroll');
      expect(scrollHint.classList.contains('is-visible')).toBe(false);
      expect(scrollHint.style.display).toBe('none');
    } finally {
      ui.destroy();
    }
  });

  it('选角页展示阵图师专属 3 灯芯池与松玉罗盘图标，结算页补齐高灯阶首领战/缺乘算/阵图联动复盘诊断且纯中文零英文泄漏', () => {
    // 1. getExclusiveWicksForWalker：阵图师精确返回 3 枚专属灯芯，其余 6 行者均返回空数组
    const fmWicks = getExclusiveWicksForWalker('formation_master');
    expect(fmWicks.map((w) => w.id)).toEqual([
      'wick_array_stake',
      'wick_trigram_core',
      'wick_bagua_lantern',
    ]);
    expect(fmWicks.map((w) => w.rarityLabel)).toEqual(['凡品', '珍品', '绝品']);
    for (const other of [
      'lantern_bearer',
      'book_burner',
      'frost_wanderer',
      'thunder_disciple',
      'faceless_actor',
      'gambler',
    ] as const) {
      expect(getExclusiveWicksForWalker(other)).toEqual([]);
    }

    // 2. computeRunDiagnosisTips：高灯阶 N14 缺 ×倍率 + 首领夜、N7 灯阶 1 首领夜、阵图师未配专属灯芯
    const baseCleanLoss: RunResultSummary = {
      victory: false,
      reachedNight: 14,
      walkerId: 'lantern_bearer',
      lampRank: 7,
      seed: 'BOSS-DIAG-L7',
      durationSeconds: 700,
      totalCasts: 112,
      cardsDrawn: 180,
      cardsBurnedOut: 12,
      highestSingleScore: 28_000,
      totalKills: 980,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'talisman_dart', tier: 3, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 2, cooldownRemaining: 0 },
      ],
      manualLevels: { flush: 4, pair: 3 },
      newUnlocks: [],
    };
    const l7N14Tips = computeRunDiagnosisTips(baseCleanLoss, 2);
    expect(l7N14Tips.map((t) => t.kind)).toEqual(['boss_mul_mult', 'boss_high_lamp']);
    expect(l7N14Tips[0]!.badge).toBe('缺乘算核');
    expect(l7N14Tips[1]!.badge).toBe('高灯首领');
    expect(l7N14Tips[1]!.text).toContain('灯阶 7');
    expect(l7N14Tips[1]!.text).toContain('1.40');
    expect(l7N14Tips[1]!.text).toContain('第 13 夜夜市');
    expect(l7N14Tips[1]!.text).toContain('战力估测条');

    const l1N7Tips = computeRunDiagnosisTips(
      {
        ...baseCleanLoss,
        reachedNight: 7,
        lampRank: 1,
        wicks: [
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        ],
      },
      2,
    );
    expect(l1N7Tips.map((t) => t.kind)).toEqual(['boss_high_lamp']);
    expect(l1N7Tips[0]!.badge).toBe('首领备战');
    expect(l1N7Tips[0]!.text).toContain('第 6 夜夜市');

    const fmNoExclusiveTips = computeRunDiagnosisTips(
      {
        ...baseCleanLoss,
        reachedNight: 5,
        walkerId: 'formation_master',
        lampRank: 3,
      },
      2,
    );
    expect(fmNoExclusiveTips.map((t) => t.kind)).toContain('formation_synergy');
    expect(fmNoExclusiveTips[0]!.text).toContain('落子灯');

    const fmHasExclusiveTips = computeRunDiagnosisTips(
      {
        ...baseCleanLoss,
        reachedNight: 5,
        walkerId: 'formation_master',
        lampRank: 3,
        wicks: [
          { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
          { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
        ],
      },
      2,
    );
    expect(fmHasExclusiveTips.map((t) => t.kind)).not.toContain('formation_synergy');

    // R1 P1 回归：阵图师在高灯阶首领夜（N14 灯阶 7）且缺乘算核、未配专属灯芯时，高灯首领优先于阵图联动不被 maxTips=2 截断
    const fmBossLossTips = computeRunDiagnosisTips(
      {
        ...baseCleanLoss,
        walkerId: 'formation_master',
        reachedNight: 14,
        lampRank: 7,
      },
      2,
    );
    expect(fmBossLossTips.map((t) => t.kind)).toEqual(['boss_mul_mult', 'boss_high_lamp']);
    expect(fmBossLossTips[1]!.badge).toBe('高灯首领');
    expect(fmBossLossTips[1]!.text).toContain('灯阶 7');
    expect(fmBossLossTips[1]!.text).toContain('战力估测条');

    // 3. WalkerSelectUI DOM 渲染：阵图师显示松玉罗盘 SVG 与 3 枚专属灯芯池，切回提灯人自动隐藏
    class SelectEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      value = '';
      placeholder = '';
      maxLength = 0;
      disabled = false;
      dataset: Record<string, string> = {};
      children: SelectEl[] = [];
      parent: SelectEl | null = null;
      ownerDocument: SelectDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      private listeners = new Map<string, (() => void)[]>();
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
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: SelectDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: SelectEl): SelectEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: SelectEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: SelectEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn();
      }
      findAll(pred: (el: SelectEl) => boolean): SelectEl[] {
        const out: SelectEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class SelectDoc {
      defaultView = null;
      head: SelectEl;
      private byId = new Map<string, SelectEl>();
      constructor() {
        this.head = new SelectEl(this, 'head');
      }
      getElementById(id: string): SelectEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): SelectEl {
        const el = new SelectEl(this, tag);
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

    const doc = new SelectDoc();
    const root = new SelectEl(doc, 'div');
    const selectUI = new WalkerSelectUI();
    selectUI.mount(root as unknown as HTMLElement);
    try {
      const metaCss = doc.getElementById(META_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(metaCss).not.toMatch(/\d+(vw|vh)\b/i);
      expect(metaCss).toContain('.iw-walker-exclusive-box');

      selectUI.update({
        unlockedWalkerIds: new Set(['lantern_bearer', 'formation_master']),
        highestClearedLampByWalker: { formation_master: 7 },
        initialWalkerId: 'formation_master',
      });
      const exBoxes = root.findAll((el) => el.classList.contains('iw-walker-exclusive-box'));
      expect(exBoxes).toHaveLength(1);
      const exPills = exBoxes[0]!.findAll((el) => el.classList.contains('iw-walker-exclusive-pill'));
      expect(exPills).toHaveLength(3);
      expect(exBoxes[0]!.allText()).toContain('落子灯');
      expect(exBoxes[0]!.allText()).toContain('三才阵芯');
      expect(exBoxes[0]!.allText()).toContain('八卦走马灯');

      // 阵图师卡片渲染八角松玉罗盘 SVG
      const fmCard = root
        .findAll((el) => el.classList.contains('iw-walker-card'))
        .find((el) => el.allText().includes('阵图师'))!;
      const fmIconHtml = fmCard
        .findAll((el) => el.innerHTML.length > 0)
        .map((el) => el.innerHTML)
        .join('');
      expect(fmIconHtml).toContain('#52C4A8');

      // 切换点击「提灯人」后专属灯芯池区块自动隐藏
      const lbCard = root
        .findAll((el) => el.classList.contains('iw-walker-card'))
        .find((el) => el.allText().includes('提灯人'))!;
      lbCard.dispatch('click');
      expect(root.findAll((el) => el.classList.contains('iw-walker-exclusive-box'))).toHaveLength(0);

      // 纯中文零英文枚举泄漏校验
      const combinedVisible = [
        ...fmWicks.map((w) => `${w.name} ${w.rarityLabel} ${w.shortEffect} ${w.tooltipText}`),
        ...l7N14Tips.map((t) => `${t.badge} ${t.text}`),
        ...fmNoExclusiveTips.map((t) => `${t.badge} ${t.text}`),
      ].join(' ');
      expect(combinedVisible).not.toMatch(
        /\b(common|uncommon|rare|legendary|formation_master|boss_mul_mult|boss_high_lamp|formation_synergy)\b/i,
      );
    } finally {
      selectUI.destroy();
    }
  });

  it('builds ArenaMap select options from ARENA_MAPS, wires WalkerSelectUI map toggle & daily fallback, and echoes map chip in RunResultUI', () => {
    // 1. 视图模型：单一真相源直连 ARENA_MAPS / ALL_ARENA_MAP_IDS，含无效输入安全回退
    const defaultOpts = buildArenaMapSelectOptions();
    expect(defaultOpts.map((o) => o.id)).toEqual([...ALL_ARENA_MAP_IDS]);
    expect(defaultOpts).toHaveLength(3);
    expect(defaultOpts[0]!.id).toBe('courtyard');
    expect(defaultOpts[0]!.name).toBe(ARENA_MAPS.courtyard.nameZh);
    expect(defaultOpts[0]!.isSelected).toBe(true);
    expect(defaultOpts[1]!.id).toBe('winding_pavilion');
    expect(defaultOpts[1]!.name).toBe(ARENA_MAPS.winding_pavilion.nameZh);
    expect(defaultOpts[1]!.isSelected).toBe(false);
    expect(defaultOpts[1]!.dimensionsLabel).toBe(
      `${ARENA_MAPS.winding_pavilion.config.width}×${ARENA_MAPS.winding_pavilion.config.height}`,
    );
    expect(defaultOpts[1]!.tooltipText).toContain(
      `${Math.round(SHALLOW_INK_SPEED_MULT * 100)}%`,
    );
    expect(defaultOpts[1]!.tooltipText).toContain(
      `${ARENA_MAPS.winding_pavilion.config.obstacles?.length ?? 0} 座雕石灯柱`,
    );
    expect(defaultOpts[2]!.id).toBe('bamboo_grove');
    expect(defaultOpts[2]!.name).toBe(ARENA_MAPS.bamboo_grove.nameZh);
    expect(defaultOpts[2]!.shortCue).toBe('六竹挡弹 · 霜径疾行');
    expect(defaultOpts[2]!.accentColor).toBe('#63B8D6');
    expect(defaultOpts[2]!.isSelected).toBe(false);
    expect(defaultOpts[2]!.dimensionsLabel).toBe(
      `${ARENA_MAPS.bamboo_grove.config.width}×${ARENA_MAPS.bamboo_grove.config.height}`,
    );

    const wpOpts = buildArenaMapSelectOptions('winding_pavilion');
    expect(wpOpts[0]!.isSelected).toBe(false);
    expect(wpOpts[1]!.isSelected).toBe(true);
    expect(wpOpts[2]!.isSelected).toBe(false);

    const bgOpts = buildArenaMapSelectOptions('bamboo_grove');
    expect(bgOpts[0]!.isSelected).toBe(false);
    expect(bgOpts[1]!.isSelected).toBe(false);
    expect(bgOpts[2]!.isSelected).toBe(true);
    expect(bgOpts[2]!.shortCue).toBe('六竹挡弹 · 霜径疾行');
    expect(bgOpts[2]!.accentColor).toBe('#63B8D6');
    expect(bgOpts[2]!.tooltipText).toContain(
      `${ARENA_MAPS.bamboo_grove.config.obstacles?.length ?? 0} 簇寒竹掩体`,
    );
    expect(bgOpts[2]!.tooltipText).toContain(
      `${ARENA_MAPS.bamboo_grove.config.terrainZones?.length ?? 0} 条霜径`,
    );
    expect(bgOpts[2]!.tooltipText).toContain(`${Math.round(FROST_GLAZE_SPEED_MULT * 100)}%`);

    expect(formatArenaMapName('winding_pavilion')).toBe('曲水墨庭');
    expect(formatArenaMapName('bamboo_grove')).toBe('墨竹寒庭');
    expect(formatArenaMapName(undefined)).toBe('宣纸古庭');
    expect(formatArenaMapName('invalid_map' as unknown as ArenaMapId)).toBe('宣纸古庭');
    expect(getArenaMapTooltip('courtyard')).toContain('宣纸古庭');
    expect(getArenaMapTooltip('winding_pavilion')).toContain('曲水墨庭');
    expect(getArenaMapTooltip('bamboo_grove')).toContain('墨竹寒庭');
    expect(getArenaMapTooltip('bamboo_grove')).toContain('6 簇寒竹掩体');
    expect(getArenaMapTooltip('bamboo_grove')).toContain('4 条霜径');
    expect(getArenaMapTooltip('bamboo_grove')).toContain(`${Math.round(FROST_GLAZE_SPEED_MULT * 100)}%`);

    // 静态 SVG 区分三张地图格局、零红橙危色且不含动态业务文案
    const cySvg = renderArenaMapSvg('courtyard', 18);
    const wpSvg = renderArenaMapSvg('winding_pavilion', 18);
    const bgSvg = renderArenaMapSvg('bamboo_grove', 18);
    expect(cySvg).toContain('#F2B35B');
    expect(wpSvg).toContain('#52C4A8');
    expect(bgSvg.startsWith('<svg')).toBe(true);
    expect(bgSvg).not.toBe(cySvg);
    expect(bgSvg).not.toBe(wpSvg);
    expect(bgSvg).toContain('#63B8D6');
    expect(bgSvg.match(/<circle\b[^>]*fill="#65C59A"/g)).toHaveLength(6);
    expect(bgSvg.match(/<rect\b[^>]*fill="#7DD0EC"/g)).toHaveLength(4);
    expect(bgSvg).toContain('fill="#F2B35B"');
    expect(bgSvg).not.toMatch(/#(?:C8412D|E03A2E|FF3322|FF4500|D9381E)/i);

    // 零英文枚举泄漏检查
    const visibleMapText = [
      ...bgOpts.map((o) => `${o.name} ${o.shortCue} ${o.subtitle} ${o.tooltipText} ${o.tags.join(' ')}`),
      formatArenaMapName('courtyard'),
      formatArenaMapName('winding_pavilion'),
      formatArenaMapName('bamboo_grove'),
    ].join(' ');
    expect(visibleMapText).not.toMatch(
      /\b(courtyard|winding_pavilion|bamboo_grove|stone_pillar|shallow_ink|bamboo_clump|frost_glaze)\b/i,
    );

    // 2. 轻量 DOM 验证 WalkerSelectUI 全斗场三图切换 + RunStartPayload 透传 + 每日挑战固定古庭
    class MapDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      value = '';
      placeholder = '';
      maxLength = 0;
      disabled = false;
      scrollHeight = 0;
      clientHeight = 0;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      children: MapDomEl[] = [];
      parent: MapDomEl | null = null;
      ownerDocument: MapDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      private listeners = new Map<string, (() => void)[]>();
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
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: MapDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      setAttribute(name: string, val: string): void {
        this.attrs.set(name, val);
      }
      getAttribute(name: string): string | null {
        return this.attrs.get(name) ?? null;
      }
      appendChild(child: MapDomEl): MapDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MapDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: MapDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      removeEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type);
        if (!list) return;
        this.listeners.set(
          type,
          list.filter((f) => f !== fn),
        );
      }
      dispatch(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn();
      }
      findAll(pred: (el: MapDomEl) => boolean): MapDomEl[] {
        const out: MapDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class MapDomDoc {
      defaultView = null;
      head: MapDomEl;
      private byId = new Map<string, MapDomEl>();
      constructor() {
        this.head = new MapDomEl(this, 'head');
      }
      getElementById(id: string): MapDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): MapDomEl {
        const el = new MapDomEl(this, tag);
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

    const doc = new MapDomDoc();
    const selectRoot = new MapDomEl(doc, 'div');
    const startedPayloads: RunStartPayload[] = [];
    const selectUI = new WalkerSelectUI({
      onStartRun: (payload) => startedPayloads.push(payload),
    });
    selectUI.mount(selectRoot as unknown as HTMLElement);
    try {
      const metaCss = doc.getElementById(META_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(metaCss).not.toMatch(/\d+(vw|vh)\b/i);
      expect(metaCss).not.toMatch(/#(?:C8412D|E03A2E|FF3322)\b/i);
      expect(metaCss).toContain('.iw-map-row');
      expect(metaCss).toContain('.iw-map-pill');
      expect(metaCss).toMatch(/\.iw-walker-shell\s+\.iw-map-grid\s*\{[^}]*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
      expect(metaCss).toContain('[data-map-id="bamboo_grove"]');
      expect(metaCss).toContain('.iw-result-chip.is-map-featured');
      expect(metaCss).toContain(
        '.iw-result-shell .iw-result-chip.is-map-featured[data-map-id="bamboo_grove"]',
      );

      selectUI.update({
        unlockedWalkerIds: new Set(['lantern_bearer', 'formation_master']),
        highestClearedLampByWalker: { lantern_bearer: 6, formation_master: 6 },
        initialWalkerId: 'formation_master',
        initialLampRank: 7,
        dailyChallenge: {
          dateUtc: '2026-12-02',
          seed: 'DAILY-20261202',
          walkerId: 'lantern_bearer',
          lampRank: 3,
          blessedWickId: 'wick_remnant_ember',
          anomalyTitle: '琉璃夜会',
          anomalyDescription: '开局随机 3 张符牌封琉璃',
          attemptedToday: false,
          clearedToday: false,
          firstRunScore: null,
          bestScore: null,
        },
      });

      const mapLabelEl = selectRoot.findAll((e) => e.classList.contains('iw-map-row-label'))[0]!;
      expect(mapLabelEl.title).toContain('宣纸古庭');
      expect(mapLabelEl.title).toContain('曲水墨庭');
      expect(mapLabelEl.title).toContain('墨竹寒庭');

      const initialMapPills = selectRoot.findAll((e) => e.classList.contains('iw-map-pill'));
      expect(initialMapPills).toHaveLength(3);
      expect(initialMapPills.map((p) => p.dataset.mapId)).toEqual([
        'courtyard',
        'winding_pavilion',
        'bamboo_grove',
      ]);
      expect(initialMapPills[0]!.classList.contains('is-selected')).toBe(true);
      expect(initialMapPills[0]!.getAttribute('aria-pressed')).toBe('true');
      expect(initialMapPills[1]!.classList.contains('is-selected')).toBe(false);
      expect(initialMapPills[2]!.classList.contains('is-selected')).toBe(false);

      const initialCta = selectRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      expect(initialCta.textContent).not.toContain('曲水墨庭');
      expect(initialCta.textContent).not.toContain('墨竹寒庭');

      // 点击切换至「墨竹寒庭」
      initialMapPills[2]!.dispatch('click');
      const bambooMapPills = selectRoot.findAll((e) => e.classList.contains('iw-map-pill'));
      expect(bambooMapPills[0]!.classList.contains('is-selected')).toBe(false);
      expect(bambooMapPills[0]!.getAttribute('aria-pressed')).toBe('false');
      expect(bambooMapPills[1]!.classList.contains('is-selected')).toBe(false);
      expect(bambooMapPills[1]!.getAttribute('aria-pressed')).toBe('false');
      expect(bambooMapPills[2]!.classList.contains('is-selected')).toBe(true);
      expect(bambooMapPills[2]!.getAttribute('aria-pressed')).toBe('true');
      const bgCta = selectRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      expect(bgCta.textContent).toContain('阵图师');
      expect(bgCta.textContent).toContain('墨竹寒庭');
      bgCta.dispatch('click');
      expect(startedPayloads).toHaveLength(1);
      expect(startedPayloads[0]!.mode).toBe('standard');
      expect(startedPayloads[0]!.arenaMapId).toBe('bamboo_grove');

      // 点击切换至「曲水墨庭」
      bambooMapPills[1]!.dispatch('click');
      const updatedMapPills = selectRoot.findAll((e) => e.classList.contains('iw-map-pill'));
      expect(updatedMapPills[0]!.classList.contains('is-selected')).toBe(false);
      expect(updatedMapPills[0]!.getAttribute('aria-pressed')).toBe('false');
      expect(updatedMapPills[1]!.classList.contains('is-selected')).toBe(true);
      expect(updatedMapPills[1]!.getAttribute('aria-pressed')).toBe('true');
      expect(updatedMapPills[2]!.classList.contains('is-selected')).toBe(false);
      expect(updatedMapPills[2]!.getAttribute('aria-pressed')).toBe('false');

      const wpCta = selectRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      expect(wpCta.textContent).toContain('阵图师');
      expect(wpCta.textContent).toContain('曲水墨庭');
      wpCta.dispatch('click');
      expect(startedPayloads).toHaveLength(2);
      expect(startedPayloads[1]!.mode).toBe('standard');
      expect(startedPayloads[1]!.arenaMapId).toBe('winding_pavilion');

      // 切到每日挑战模式：明确展示固定斗场为宣纸古庭，且开局固定透传 courtyard（不受标准局已选曲水墨庭污染）
      const dailyTabBtn = selectRoot.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.startsWith('每日挑战'),
      )[0]!;
      dailyTabBtn.dispatch('click');
      expect(selectRoot.findAll((e) => e.classList.contains('iw-map-pill'))).toHaveLength(0);
      expect(selectRoot.allText()).toContain('斗场：宣纸古庭');
      const dailyCta = selectRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      dailyCta.dispatch('click');
      expect(startedPayloads).toHaveLength(3);
      expect(startedPayloads[2]!.mode).toBe('daily');
      expect(startedPayloads[2]!.arenaMapId).toBe('courtyard');

      // 切回标准局，并在后续 update(...) 后依然保留先前选中的「曲水墨庭」
      const stdTabBtn = selectRoot.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.startsWith('标准局'),
      )[0]!;
      stdTabBtn.dispatch('click');
      selectUI.update({
        unlockedWalkerIds: new Set(['lantern_bearer', 'formation_master']),
        highestClearedLampByWalker: { lantern_bearer: 6, formation_master: 6 },
        initialArenaMapId: 'courtyard',
      });
      const restoredWpPill = selectRoot.findAll(
        (e) => e.classList.contains('iw-map-pill') && e.dataset.mapId === 'winding_pavilion',
      )[0]!;
      expect(restoredWpPill.classList.contains('is-selected')).toBe(true);
      expect(restoredWpPill.getAttribute('aria-pressed')).toBe('true');
      const restoredCta = selectRoot.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      expect(restoredCta.textContent).toContain('曲水墨庭');
      restoredCta.dispatch('click');
      expect(startedPayloads).toHaveLength(4);
      expect(startedPayloads[3]!.mode).toBe('standard');
      expect(startedPayloads[3]!.arenaMapId).toBe('winding_pavilion');
    } finally {
      selectUI.destroy();
    }

    // initialArenaMapId 预选生效验证（曲水墨庭 / 墨竹寒庭）
    const preselectRoot = new MapDomEl(doc, 'div');
    const preselectUI = new WalkerSelectUI();
    preselectUI.mount(preselectRoot as unknown as HTMLElement);
    try {
      preselectUI.update({
        unlockedWalkerIds: new Set(['lantern_bearer']),
        highestClearedLampByWalker: {},
        initialArenaMapId: 'winding_pavilion',
      });
      const wpPill = preselectRoot.findAll(
        (e) => e.classList.contains('iw-map-pill') && e.dataset.mapId === 'winding_pavilion',
      )[0]!;
      expect(wpPill.classList.contains('is-selected')).toBe(true);
      expect(wpPill.getAttribute('aria-pressed')).toBe('true');
    } finally {
      preselectUI.destroy();
    }

    const preselectBambooRoot = new MapDomEl(doc, 'div');
    const preselectBambooUI = new WalkerSelectUI();
    preselectBambooUI.mount(preselectBambooRoot as unknown as HTMLElement);
    try {
      preselectBambooUI.update({
        unlockedWalkerIds: new Set(['lantern_bearer']),
        highestClearedLampByWalker: {},
        initialArenaMapId: 'bamboo_grove',
      });
      const bgPill = preselectBambooRoot.findAll(
        (e) => e.classList.contains('iw-map-pill') && e.dataset.mapId === 'bamboo_grove',
      )[0]!;
      expect(bgPill.classList.contains('is-selected')).toBe(true);
      expect(bgPill.getAttribute('aria-pressed')).toBe('true');
      expect(
        bgPill
          .findAll((e) => e.innerHTML.length > 0)
          .map((e) => e.innerHTML)
          .join(''),
      ).toContain('#63B8D6');
    } finally {
      preselectBambooUI.destroy();
    }

    // 3. RunResultUI 顶部元信息条：缺省不追加芯片；非默认斗场（winding_pavilion / bamboo_grove）亮 featured + dataset.mapId，courtyard 非 featured
    const resultRoot = new MapDomEl(doc, 'div');
    const resultUI = new RunResultUI();
    resultUI.mount(resultRoot as unknown as HTMLElement);
    try {
      const baseSummary: RunResultSummary = {
        victory: true,
        reachedNight: 20,
        walkerId: 'formation_master',
        lampRank: 7,
        seed: 'MAP-ECHO-TEST',
        durationSeconds: 1200,
        totalCasts: 140,
        cardsDrawn: 200,
        cardsBurnedOut: 12,
        highestSingleScore: 95_000,
        totalKills: 1850,
        wicks: [
          { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
          { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
        ],
        weapons: [{ id: 'brush_edge', tier: 3, cooldownRemaining: 0 }],
        manualLevels: { pair: 4 },
        newUnlocks: [],
      };

      // 未传 arenaMapId -> 向后兼容不展示地图芯片
      resultUI.update(baseSummary);
      const chipsWithoutMap = resultRoot.findAll((e) => e.classList.contains('iw-result-chip'));
      expect(chipsWithoutMap.some((c) => c.textContent.startsWith('斗场'))).toBe(false);

      // 传入 winding_pavilion -> 渲染带 featured 样式与 dataset.mapId 的「斗场 · 曲水墨庭」及规则悬浮提示
      resultUI.update({ ...baseSummary, arenaMapId: 'winding_pavilion' });
      const wpChip = resultRoot.findAll(
        (e) => e.classList.contains('iw-result-chip') && e.textContent.startsWith('斗场'),
      )[0];
      expect(wpChip).toBeDefined();
      expect(wpChip!.textContent).toBe('斗场 · 曲水墨庭');
      expect(wpChip!.classList.contains('is-map-featured')).toBe(true);
      expect(wpChip!.dataset.mapId).toBe('winding_pavilion');
      expect(wpChip!.title).toContain('雕石灯柱');

      // 传入 bamboo_grove -> 渲染带 featured 样式与 dataset.mapId 的「斗场 · 墨竹寒庭」及寒竹/霜径规则悬浮提示
      resultUI.update({ ...baseSummary, arenaMapId: 'bamboo_grove' });
      const bgChip = resultRoot.findAll(
        (e) => e.classList.contains('iw-result-chip') && e.textContent.startsWith('斗场'),
      )[0];
      expect(bgChip).toBeDefined();
      expect(bgChip!.textContent).toBe('斗场 · 墨竹寒庭');
      expect(bgChip!.classList.contains('is-map-featured')).toBe(true);
      expect(bgChip!.dataset.mapId).toBe('bamboo_grove');
      expect(bgChip!.title).toContain('6 簇寒竹掩体');
      expect(bgChip!.title).toContain(`${Math.round(FROST_GLAZE_SPEED_MULT * 100)}%`);

      // 传入 courtyard -> 渲染常规「斗场 · 宣纸古庭」（非 featured，带 dataset.mapId）
      resultUI.update({ ...baseSummary, arenaMapId: 'courtyard' });
      const cyChip = resultRoot.findAll(
        (e) => e.classList.contains('iw-result-chip') && e.textContent.startsWith('斗场'),
      )[0];
      expect(cyChip).toBeDefined();
      expect(cyChip!.textContent).toBe('斗场 · 宣纸古庭');
      expect(cyChip!.classList.contains('is-map-featured')).toBe(false);
      expect(cyChip!.dataset.mapId).toBe('courtyard');

      // 传入未知/非法 arenaMapId -> 安全归一化回非 featured「斗场 · 宣纸古庭」
      resultUI.update({
        ...baseSummary,
        arenaMapId: 'invalid_corrupt_map' as unknown as ArenaMapId,
      });
      const fallbackChip = resultRoot.findAll(
        (e) => e.classList.contains('iw-result-chip') && e.textContent.startsWith('斗场'),
      )[0];
      expect(fallbackChip).toBeDefined();
      expect(fallbackChip!.textContent).toBe('斗场 · 宣纸古庭');
      expect(fallbackChip!.classList.contains('is-map-featured')).toBe(false);
      expect(fallbackChip!.dataset.mapId).toBe('courtyard');
    } finally {
      resultUI.destroy();
    }
  });

  it('manages WalkerSelectUI 7-walker grid scroll-hint lifecycle, cleans up watchers, and resets internal state on destroy', () => {
    let rafSeq = 0;
    const pendingRafs = new Map<number, () => void>();
    const cancelledRafIds: number[] = [];
    const windowListeners = new Map<string, Set<() => void>>();
    let observedTargets = 0;
    let resizeObserverCallbacks: (() => void)[] = [];
    let resizeObserverDisconnected = 0;

    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeObserverCallbacks.push(cb);
      }
      observe(): void {
        observedTargets += 1;
      }
      disconnect(): void {
        resizeObserverDisconnected += 1;
      }
    }

    const mockWindow = {
      requestAnimationFrame: (cb: () => void) => {
        rafSeq += 1;
        pendingRafs.set(rafSeq, cb);
        return rafSeq;
      },
      cancelAnimationFrame: (id: number) => {
        if (pendingRafs.delete(id)) {
          cancelledRafIds.push(id);
        }
      },
      addEventListener: (type: string, fn: () => void) => {
        const set = windowListeners.get(type) ?? new Set();
        set.add(fn);
        windowListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        windowListeners.get(type)?.delete(fn);
      },
      ResizeObserver: MockResizeObserver,
    };

    class ScrollDomEl {
      tagName: string;
      private _className = '';
      id = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      value = '';
      placeholder = '';
      maxLength = 0;
      disabled = false;
      scrollHeight = 520;
      clientHeight = 560;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      children: ScrollDomEl[] = [];
      parent: ScrollDomEl | null = null;
      ownerDocument: ScrollDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      listeners = new Map<string, (() => void)[]>();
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
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: ScrollDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      setAttribute(name: string, val: string): void {
        this.attrs.set(name, val);
      }
      getAttribute(name: string): string | null {
        return this.attrs.get(name) ?? null;
      }
      appendChild(child: ScrollDomEl): ScrollDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: ScrollDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: ScrollDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      removeEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type);
        if (!list) return;
        this.listeners.set(
          type,
          list.filter((f) => f !== fn),
        );
      }
      dispatch(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn();
      }
      findAll(pred: (el: ScrollDomEl) => boolean): ScrollDomEl[] {
        const out: ScrollDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }

    class ScrollDomDoc {
      defaultView = mockWindow;
      head: ScrollDomEl;
      private byId = new Map<string, ScrollDomEl>();
      constructor() {
        this.head = new ScrollDomEl(this, 'head');
      }
      getElementById(id: string): ScrollDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ScrollDomEl {
        const el = new ScrollDomEl(this, tag);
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

    const doc = new ScrollDomDoc();
    const root = new ScrollDomEl(doc, 'div');
    const started: RunStartPayload[] = [];
    const ui = new WalkerSelectUI({ onStartRun: (p) => started.push(p) });

    ui.mount(root as unknown as HTMLElement);
    const metaCss = doc.getElementById(META_STYLE_ELEMENT_ID)?.textContent ?? '';
    expect(metaCss).not.toMatch(/\d+(vw|vh)\b/i);
    expect(metaCss).not.toMatch(/#(?:C8412D|E03A2E|FF3322)\b/i);
    expect(metaCss).toContain('.iw-walker-grid-col');
    expect(metaCss).toContain('.iw-walker-grid-scroll-hint');
    expect(metaCss).toContain('.iw-walker-grid::-webkit-scrollbar');

    ui.update({
      unlockedWalkerIds: new Set(['lantern_bearer', 'formation_master']),
      unlockedDeckIds: new Set(['standard_40', 'wax_sealed_32']),
      highestClearedLampByWalker: { lantern_bearer: 6, formation_master: 6 },
      initialWalkerId: 'formation_master',
      initialDeckId: 'wax_sealed_32',
      initialArenaMapId: 'winding_pavilion',
      initialLampRank: 5,
      initialSeed: 'CUSTOM-720P',
    });

    const gridCol = root.findAll((e) => e.classList.contains('iw-walker-grid-col'))[0];
    const grid = root.findAll((e) => e.classList.contains('iw-walker-grid'))[0]!;
    const hint = root.findAll((e) => e.classList.contains('iw-walker-grid-scroll-hint'))[0]!;
    expect(gridCol).toBeDefined();
    expect(observedTargets).toBe(1);
    expect(hint.textContent).toBe('↓ 向下滚动查看全部 7 位行者');

    // 1. 完整装下（520 <= 560）时隐藏滚动提示
    expect(hint.classList.contains('is-visible')).toBe(false);
    expect(hint.style.display).toBe('none');

    // 2. 容器变矮出现溢出（820 > 460）时，ResizeObserver 触发后自动显露提示
    grid.scrollHeight = 820;
    grid.clientHeight = 460;
    grid.scrollTop = 0;
    for (const cb of resizeObserverCallbacks) cb();
    expect(hint.classList.contains('is-visible')).toBe(true);
    expect(hint.style.display).toBe('flex');

    // 3. 点击滚动提示推进 scrollTop（未到底仍保持可见），滚到底部派发 scroll 事件后自动隐藏
    hint.dispatch('click');
    expect(grid.scrollTop).toBeGreaterThanOrEqual(140);
    expect(hint.classList.contains('is-visible')).toBe(true);
    expect(hint.style.display).toBe('flex');
    grid.scrollTop = 360;
    grid.dispatch('scroll');
    expect(hint.classList.contains('is-visible')).toBe(false);
    expect(hint.style.display).toBe('none');

    // 4. destroy() 彻底拆除 scroll / resize / ResizeObserver / rAF，并重置内部选中状态
    expect(pendingRafs.size).toBeGreaterThan(0);
    ui.destroy();
    expect(pendingRafs.size).toBe(0);
    expect(cancelledRafIds.length).toBeGreaterThan(0);
    expect(grid.listeners.get('scroll') ?? []).toHaveLength(0);
    expect(windowListeners.get('resize')?.size ?? 0).toBe(0);
    expect(resizeObserverDisconnected).toBe(1);

    // 5. 同一实例重新 mount + update（不传任何 initial*）时，所有内部字段均已重置回默认值
    resizeObserverCallbacks = [];
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update({
        unlockedWalkerIds: new Set(['lantern_bearer', 'formation_master']),
        unlockedDeckIds: new Set(['standard_40', 'wax_sealed_32']),
        highestClearedLampByWalker: { lantern_bearer: 6, formation_master: 6 },
      });
      const cta = root.findAll((e) => e.classList.contains('iw-primary-cta'))[0]!;
      cta.dispatch('click');
      expect(started).toHaveLength(1);
      expect(started[0]).toMatchObject({
        mode: 'standard',
        walkerId: 'lantern_bearer',
        starterDeckId: 'standard_40',
        arenaMapId: 'courtyard',
        lampRank: 1,
        customSeed: null,
      });
    } finally {
      ui.destroy();
    }
  });

  it('forward-compatibly resolves ArenaMap short cues, accent colors, and generic terrain tooltips for future maps without English enum leaks', () => {
    // 1. 既有三图精确返回值保持零回归
    expect(getArenaMapShortCue('courtyard')).toBe('开阔方庭 · 无遮拦');
    expect(getArenaMapShortCue('winding_pavilion')).toBe('四灯柱挡弹 · 曲水石桥');
    expect(getArenaMapShortCue('bamboo_grove')).toBe('六竹挡弹 · 霜径疾行');
    expect(getArenaMapAccentColor('courtyard')).toBe(UI_THEME.lanternWarm);
    expect(getArenaMapAccentColor('winding_pavilion')).toBe('#52C4A8');
    expect(getArenaMapAccentColor('bamboo_grove')).toBe('#63B8D6');

    const opts = buildArenaMapSelectOptions();
    expect(opts[0]!.shortCue).toBe(getArenaMapShortCue('courtyard'));
    expect(opts[0]!.accentColor).toBe(getArenaMapAccentColor('courtyard'));
    expect(opts[1]!.shortCue).toBe(getArenaMapShortCue('winding_pavilion'));
    expect(opts[1]!.accentColor).toBe(getArenaMapAccentColor('winding_pavilion'));
    expect(opts[2]!.shortCue).toBe(getArenaMapShortCue('bamboo_grove'));
    expect(opts[2]!.accentColor).toBe(getArenaMapAccentColor('bamboo_grove'));

    // 2. 未知未来第 4 张图 ID（尚未注册于 ARENA_MAPS）：安全中文与 §7 松玉青兜底，不崩、不返 undefined、无英文枚举
    const futureMapId = 'future_test_map' as unknown as ArenaMapId;
    const unknownCue = getArenaMapShortCue(futureMapId);
    expect(typeof unknownCue).toBe('string');
    expect(unknownCue.trim().length).toBeGreaterThan(0);
    expect(unknownCue).not.toMatch(/[a-zA-Z]{2,}/);
    expect(unknownCue).not.toMatch(/\b(future_test_map|undefined|null|NaN)\b/i);

    const unknownAccent = getArenaMapAccentColor(futureMapId);
    expect(unknownAccent).toBe('#52C4A8');
    expect(unknownAccent).not.toMatch(/^#(?:C8412D|E03A2E|FF3322)$/i);

    // 3. 模拟未来合入第 4 张地图：自动按 tagsZh / subtitleZh 与通用地形配置生成纯中文文案
    const mutableMaps = ARENA_MAPS as Record<string, ArenaMapMeta>;
    try {
      mutableMaps[futureMapId] = {
        id: futureMapId,
        nameZh: '墨梅石苑',
        subtitleZh: '梅影石苑 · 残碑挡镖 · 雾径缓行',
        tagsZh: ['1720×1120', '残碑掩体', '雾径缓行'],
        config: {
          id: futureMapId,
          width: 1720,
          height: 1120,
          wallInset: 48,
          obstacles: [
            {
              id: 'stele_1',
              kind: 'stone_pillar',
              x: 600,
              y: 560,
              radius: 34,
              blocksEnemyProjectiles: true,
            },
            {
              id: 'stele_2',
              kind: 'stone_pillar',
              x: 1120,
              y: 560,
              radius: 34,
              blocksEnemyProjectiles: true,
            },
          ],
          terrainZones: [
            {
              id: 'mist_lane_1',
              kind: 'shallow_ink',
              x: 420,
              y: 200,
              width: 880,
              height: 90,
              speedMult: 0.82,
            },
          ],
        },
      };

      expect(getArenaMapShortCue(futureMapId)).toBe('残碑掩体 · 雾径缓行');
      expect(getArenaMapAccentColor(futureMapId)).toBe('#52C4A8');

      const futureTooltip = getArenaMapTooltip(futureMapId);
      expect(futureTooltip).toContain('【墨梅石苑 · 1720×1120】');
      expect(futureTooltip).toContain('梅影石苑 · 残碑挡镖 · 雾径缓行');
      expect(futureTooltip).toContain('2 处场内掩体');
      expect(futureTooltip).toContain('1 处地形缓行区');
      expect(futureTooltip).toContain('82%');
      expect(futureTooltip).toContain('1720×1120 / 残碑掩体 / 雾径缓行');
      expect(futureTooltip).not.toContain('曲水');
      expect(futureTooltip).not.toMatch(/\b(future_test_map|stone_pillar|shallow_ink|undefined|null|NaN)\b/i);

      // tagsZh 为空时自动回退 subtitleZh
      mutableMaps[futureMapId] = {
        ...mutableMaps[futureMapId]!,
        tagsZh: [],
      };
      expect(getArenaMapShortCue(futureMapId)).toBe('梅影石苑 · 残碑挡镖 · 雾径缓行');
    } finally {
      delete mutableMaps[futureMapId];
    }
  });

  it('Round 2 [P1-4] regression: aligns computeRunMetricsView upgradedManuals 1:1 with HudUI (allHandBaseMultBonus, 5-misc temp +1 level, handPowerMult, and 1x floor)', () => {
    const baseSummary: RunResultSummary = {
      victory: true,
      reachedNight: 20,
      walkerId: 'frost_wanderer',
      lampRank: 4,
      seed: 'P1-4-MANUAL-ALIGN',
      durationSeconds: 1200,
      totalCasts: 120,
      cardsDrawn: 180,
      cardsBurnedOut: 10,
      highestSingleScore: 150_000,
      totalKills: 1600,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 12 },
      ],
      weapons: [{ id: 'brush_edge', tier: 3, cooldownRemaining: 0 }],
      manualLevels: {
        high_card: 2,
        pair: 2,
        flush: 3,
      },
      allHandBaseMultBonus: 1,
      newUnlocks: [],
    };

    // 1. 赤月焚纸（allHandBaseMultBonus = +1）+ 非 5 杂构筑：严格对齐 HudUI（含同元素 Lv.3 → 同元素顺子 Lv.3(承) 继承）
    const anomalyVm = computeRunMetricsView(baseSummary);
    expect(anomalyVm.upgradedManuals).toHaveLength(4);
    const highCardEntry = anomalyVm.upgradedManuals.find((m) => m.name === '散牌')!;
    const pairEntry = anomalyVm.upgradedManuals.find((m) => m.name === '对子')!;
    const flushEntry = anomalyVm.upgradedManuals.find((m) => m.name === '同元素')!;
    const sfInheritedEntry = anomalyVm.upgradedManuals.find((m) => m.name === '同元素顺子')!;
    expect(sfInheritedEntry).toMatchObject({
      handType: 'straight_flush',
      level: 3,
      ownLevel: 1,
      inheritedFrom: 'flush',
      effectiveLevel: 3,
    });

    // 散牌 Lv.2: 20 chips × max(1, (2 + 1) * 0.3 = 0.9 -> 1) = 20
    expect(highCardEntry).toMatchObject({
      handType: 'high_card',
      name: '散牌',
      level: 2,
      effectiveLevel: 2,
      tempLevelBonus: 0,
      baseChips: 20,
      baseMult: 3,
      handPowerMult: 0.3,
      effectiveBaseScore: 20,
      baseText: '20×3×0.3 → 20',
    });
    // 对子 Lv.2: 30 chips × (3 + 1 = 4) mult × 1.1 = 132
    expect(pairEntry).toMatchObject({
      handType: 'pair',
      name: '对子',
      level: 2,
      effectiveLevel: 2,
      tempLevelBonus: 0,
      baseChips: 30,
      baseMult: 4,
      handPowerMult: 1.1,
      effectiveBaseScore: 132,
      baseText: '30×4×1.1 → 132',
    });
    // 同元素 Lv.3: 102 chips × (10 + 1 = 11) mult × 1.52 = 1705
    expect(flushEntry).toMatchObject({
      handType: 'flush',
      name: '同元素',
      level: 3,
      effectiveLevel: 3,
      tempLevelBonus: 0,
      baseChips: 102,
      baseMult: 11,
      handPowerMult: 1.52,
      effectiveBaseScore: 1705,
      baseText: '102×11×1.52 → 1705',
    });
    expect(formatRunShareText(baseSummary)).toContain(
      '诀谱：散牌 Lv.2 · 对子 Lv.2 · 同元素 Lv.3 · 同元素顺子 Lv.3(承)',
    );

    // 2. 5 杂门派「墨海通玄」临时全牌型 +1 级（仍仅展示实际已升级 manualLevels > 1 的诀谱，Lv.1 不污染列表）
    const fiveMiscWicks = [
      { id: 'wick_double_echo', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_all_in_ink', sect: 'misc' as const, stacks: 0 },
    ];
    const fiveMiscSummary: RunResultSummary = {
      ...baseSummary,
      wicks: fiveMiscWicks,
      manualLevels: { high_card: 1, pair: 2 },
      allHandBaseMultBonus: 0,
    };
    const fiveMiscVm = computeRunMetricsView(fiveMiscSummary);
    expect(fiveMiscVm.upgradedManuals).toHaveLength(1);
    // 对子 Lv.2 + 墨海通玄 +1 = 生效 Lv.3: 44 chips × 4 mult × 1.1 = 194
    expect(fiveMiscVm.upgradedManuals[0]).toMatchObject({
      handType: 'pair',
      name: '对子',
      level: 2,
      effectiveLevel: 3,
      tempLevelBonus: 1,
      baseChips: 44,
      baseMult: 4,
      handPowerMult: 1.1,
      effectiveBaseScore: 194,
      baseText: '44×4×1.1 → 194',
    });
    expect(formatRunShareText(fiveMiscSummary)).toContain('诀谱：对子 Lv.2+1');

    // 3. 5 杂「墨海通玄」(+1级) + 「赤月焚纸」(+1倍) 叠加：对子 Lv.2 -> 生效 Lv.3 (44×5×1.1 → 242)
    const combinedVm = computeRunMetricsView({
      ...fiveMiscSummary,
      allHandBaseMultBonus: 1,
    });
    expect(combinedVm.upgradedManuals[0]).toMatchObject({
      level: 2,
      effectiveLevel: 3,
      tempLevelBonus: 1,
      baseChips: 44,
      baseMult: 5,
      handPowerMult: 1.1,
      effectiveBaseScore: 242,
      baseText: '44×5×1.1 → 242',
    });

    // 4. 边界防御：负数/NaN 异象加成钳制为 0，浮点 manualLevels 向下取整
    const sanitizedVm = computeRunMetricsView({
      ...baseSummary,
      manualLevels: { pair: 2.9, high_card: Number.NaN },
      allHandBaseMultBonus: -5,
    });
    expect(sanitizedVm.upgradedManuals).toHaveLength(1);
    expect(sanitizedVm.upgradedManuals[0]).toMatchObject({
      level: 2,
      effectiveLevel: 2,
      baseChips: 30,
      baseMult: 3,
      handPowerMult: 1.1,
      effectiveBaseScore: 99,
      baseText: '30×3×1.1 → 99',
    });

    // 5. [BAL-CARDS-02] 同源继承：flush Lv.12 + straight_flush 自身 Lv.2 -> 结算与战报按 Lv.12(承) 展示并算分
    const inheritedSummary: RunResultSummary = {
      ...baseSummary,
      allHandBaseMultBonus: 0,
      manualLevels: { flush: 12, straight_flush: 2 },
    };
    const inheritedVm = computeRunMetricsView(inheritedSummary);
    expect(inheritedVm.upgradedManuals).toHaveLength(2);
    const sfManual = inheritedVm.upgradedManuals.find((m) => m.handType === 'straight_flush')!;
    expect(sfManual).toMatchObject({
      level: 12,
      ownLevel: 2,
      inheritedFrom: 'flush',
      effectiveLevel: 12,
      baseChips: 710,
      baseMult: 76,
      effectiveBaseScore: 107920,
    });
    expect(formatRunShareText(inheritedSummary)).toContain('同元素顺子 Lv.12(承)');
  });

  it('RunResultUI DOM renders 5-misc temporary level badge (Lv.X+1 + tooltip) and Crimson Moon anomaly header cleanly', () => {
    class ManualDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      children: ManualDomEl[] = [];
      parent: ManualDomEl | null = null;
      ownerDocument: ManualDomDoc;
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
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: ManualDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: ManualDomEl): ManualDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: ManualDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: ManualDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {
        // noop
      }
      removeEventListener(): void {
        // noop
      }
      findAll(pred: (el: ManualDomEl) => boolean): ManualDomEl[] {
        const out: ManualDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }

    class ManualDomDoc {
      defaultView = null;
      head: ManualDomEl;
      private byId = new Map<string, ManualDomEl>();
      constructor() {
        this.head = new ManualDomEl(this, 'head');
      }
      getElementById(id: string): ManualDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ManualDomEl {
        const el = new ManualDomEl(this, tag);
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

    const fiveMiscWicks = [
      { id: 'wick_double_echo', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_all_in_ink', sect: 'misc' as const, stacks: 0 },
    ];

    const baseSummary: RunResultSummary = {
      victory: true,
      reachedNight: 20,
      walkerId: 'frost_wanderer',
      lampRank: 4,
      seed: 'RESULT-MANUAL-DOM',
      durationSeconds: 1180,
      totalCasts: 115,
      cardsDrawn: 170,
      cardsBurnedOut: 9,
      highestSingleScore: 142_000,
      totalKills: 1520,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 6 },
      ],
      weapons: [{ id: 'brush_edge', tier: 3, cooldownRemaining: 0 }],
      manualLevels: { pair: 2 },
      newUnlocks: [],
    };

    const doc = new ManualDomDoc();
    const root = new ManualDomEl(doc, 'div');
    const ui = new RunResultUI();
    ui.mount(root as unknown as HTMLElement);
    try {
      // 1. 标准局（tempLevelBonus === 0、无异象）：展示「对子 Lv.2」（绝无 +0）与「基础 30×3×1.1 → 99」，不显示赤月焚纸副标题
      ui.update(baseSummary);
      const stdRows = root.findAll((e) => e.classList.contains('iw-drawer-row'));
      expect(stdRows).toHaveLength(1);
      expect(stdRows[0]!.children[0]!.textContent).toBe('对子 Lv.2');
      expect(stdRows[0]!.children[0]!.textContent).not.toContain('+0');
      expect(stdRows[0]!.children[1]!.textContent).toBe('基础 30×3×1.1 → 99');
      expect(stdRows[0]!.title).toBe('');
      expect(root.allText()).not.toContain('赤月焚纸');

      // 2. 5 杂「墨海通玄」局（tempLevelBonus === 1）：展示「对子 Lv.2+1」，tooltip 含「墨海通玄」与「生效 Lv.3」
      ui.update({
        ...baseSummary,
        wicks: fiveMiscWicks,
        allHandBaseMultBonus: 0,
      });
      const miscRows = root.findAll((e) => e.classList.contains('iw-drawer-row'));
      expect(miscRows).toHaveLength(1);
      expect(miscRows[0]!.children[0]!.textContent).toBe('对子 Lv.2+1');
      expect(miscRows[0]!.children[1]!.textContent).toBe('基础 44×4×1.1 → 194');
      expect(miscRows[0]!.title).toContain('墨海通玄');
      expect(miscRows[0]!.title).toContain('生效 Lv.3');
      expect(miscRows[0]!.title).not.toContain('赤月焚纸');
      expect(root.allText()).not.toContain('赤月焚纸');

      // 3. 每日异象「赤月焚纸」（allHandBaseMultBonus: 1）：渲染副标题标注并同步展示「基础 30×4×1.1 → 132」
      ui.update({
        ...baseSummary,
        allHandBaseMultBonus: 1,
      });
      const anomalySubtitles = root.findAll((e) => e.classList.contains('iw-overview-subtitle'));
      expect(anomalySubtitles.some((el) => el.textContent.includes('赤月焚纸：全+1倍'))).toBe(true);
      const anomalyRows = root.findAll((e) => e.classList.contains('iw-drawer-row'));
      expect(anomalyRows).toHaveLength(1);
      expect(anomalyRows[0]!.children[0]!.textContent).toBe('对子 Lv.2');
      expect(anomalyRows[0]!.children[1]!.textContent).toBe('基础 30×4×1.1 → 132');
      expect(anomalyRows[0]!.title).toContain('赤月焚纸');

      // 4. 5 杂「墨海通玄」+「赤月焚纸」叠加：对子 Lv.2+1 + 基础 44×5×1.1 → 242 + 双说明 tooltip
      ui.update({
        ...baseSummary,
        wicks: fiveMiscWicks,
        allHandBaseMultBonus: 1,
      });
      const comboRows = root.findAll((e) => e.classList.contains('iw-drawer-row'));
      expect(comboRows).toHaveLength(1);
      expect(comboRows[0]!.children[0]!.textContent).toBe('对子 Lv.2+1');
      expect(comboRows[0]!.children[1]!.textContent).toBe('基础 44×5×1.1 → 242');
      expect(comboRows[0]!.title).toContain('墨海通玄');
      expect(comboRows[0]!.title).toContain('生效 Lv.3');
      expect(comboRows[0]!.title).toContain('赤月焚纸');
      expect(root.allText()).toContain('（赤月焚纸：全+1倍）');

      // 5. 边界防御：非法/小数 < 1 的 allHandBaseMultBonus 不泄漏「赤月焚纸」，5 杂全 Lv.1 给出临时 +1 级提示
      ui.update({
        ...baseSummary,
        wicks: fiveMiscWicks,
        manualLevels: { pair: 1 },
        allHandBaseMultBonus: 0.5,
      });
      expect(root.allText()).not.toContain('赤月焚纸');
      expect(root.allText()).toContain('所有诀谱均为 Lv.1（墨海通玄临时 +1 级）');
    } finally {
      ui.destroy();
    }
  });

  it('[RT7-P2-2] computeNextUnlockGoals 与 achievements.ts 同步：N7/N14 到点过夜未真击杀 Boss 不得静默隐藏无面伶/阵图师目标，且不出现超上限进度文案', () => {
    const otherUnlocked = ACHIEVEMENTS.map((a) => a.id).filter(
      (id) => id !== 'ach_defeat_night_7_boss' && id !== 'ach_defeat_night_14_boss',
    );
    const makeSummary = (overrides: Partial<RunResultSummary>): RunResultSummary => ({
      victory: false,
      walkerId: 'lantern_bearer',
      lampRank: 1,
      seed: 'RT7-P2-2-BOSS-GOAL',
      reachedNight: 11,
      maxNights: 20,
      durationSeconds: 480,
      totalKills: 620,
      highestSingleScore: 42000,
      totalCasts: 70,
      cardsDrawn: 120,
      cardsBurnedOut: 2,
      wicks: [],
      weapons: [],
      manualLevels: {},
      newUnlocks: [],
      unlockedAchievementIds: otherUnlocked,
      ...overrides,
    });

    // N10 过关但 bossDefeatedNights 为空 → 保留 N7/N14 两个未解锁首领目标，且 N7 不显示「10 / 7 夜」
    const missedBoth = computeNextUnlockGoals(
      makeSummary({
        reachedNight: 11,
        runAchievementProgress: { nightsCleared: 10, bossDefeatedNights: [] },
      }),
      3,
    );
    const goal7 = missedBoth.find((g) => g.achievementId === 'ach_defeat_night_7_boss');
    expect(goal7).toBeDefined();
    expect(goal7!.progressText).not.toContain('10 / 7');
    expect(goal7!.progressText).toContain('待击败纸面判官');
    expect(goal7!.progressRatio).toBeLessThan(1);

    // N20 通关（victory: true）但 bossDefeatedNights 仅含 [7] → 隐藏 N7、保留 N14 且不显示「20 / 14 夜」
    const missedN14 = computeNextUnlockGoals(
      makeSummary({
        victory: true,
        reachedNight: 20,
        runAchievementProgress: { nightsCleared: 20, bossDefeatedNights: [7] },
      }),
      3,
    );
    expect(missedN14.find((g) => g.achievementId === 'ach_defeat_night_7_boss')).toBeUndefined();
    const goal14 = missedN14.find((g) => g.achievementId === 'ach_defeat_night_14_boss');
    expect(goal14).toBeDefined();
    expect(goal14!.progressText).not.toContain('20 / 14');
    expect(goal14!.progressText).toContain('待击败千灯阁');
    expect(goal14!.progressRatio).toBeLessThan(1);

    // 真实双杀 [7, 14] → 两者均隐藏
    const killedBoth = computeNextUnlockGoals(
      makeSummary({
        victory: true,
        reachedNight: 20,
        runAchievementProgress: { nightsCleared: 20, bossDefeatedNights: [7, 14] },
      }),
      3,
    );
    expect(killedBoth).toHaveLength(0);
  });

  it('[QA-FIX-INHERIT-DRAWER] 战中 Tab 抽屉与结算页按有效等级过滤：仅升同元素/三条时完整展示 5 本诀谱与 (承) 标记，全 Lv.1 仍保底空态文案', () => {
    const fiveMiscWicks = [
      { id: 'wick_double_echo', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc' as const, stacks: 0 },
      { id: 'wick_all_in_ink', sect: 'misc' as const, stacks: 0 },
    ];

    const baseSummary: RunResultSummary = {
      victory: true,
      reachedNight: 20,
      walkerId: 'lantern_bearer',
      lampRank: 4,
      seed: 'QA-INHERIT-DRAWER',
      durationSeconds: 1200,
      totalCasts: 140,
      cardsDrawn: 200,
      cardsBurnedOut: 8,
      highestSingleScore: 320_000,
      totalKills: 1800,
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
      weapons: [{ id: 'brush_edge', tier: 3, cooldownRemaining: 0 }],
      manualLevels: {
        flush: 15,
        three_of_a_kind: 10,
      },
      newUnlocks: [],
    };

    // 1. computeRunMetricsView：{ flush: 15, three_of_a_kind: 10 }（其余均 Lv.1）返回全部 5 本有效等级 > 1 诀谱
    const vm = computeRunMetricsView(baseSummary);
    expect(vm.upgradedManuals.map((m) => m.handType)).toEqual([
      'three_of_a_kind',
      'flush',
      'four_of_a_kind',
      'straight_flush',
      'five_of_a_kind',
    ]);
    const byHand = Object.fromEntries(vm.upgradedManuals.map((m) => [m.handType, m]));
    expect(byHand.three_of_a_kind).toMatchObject({
      name: '三条',
      level: 10,
      effectiveLevel: 10,
      tempLevelBonus: 0,
    });
    expect(byHand.three_of_a_kind!.inheritedFrom).toBeUndefined();
    expect(byHand.flush).toMatchObject({
      name: '同元素',
      level: 15,
      effectiveLevel: 15,
      tempLevelBonus: 0,
    });
    expect(byHand.flush!.inheritedFrom).toBeUndefined();
    expect(byHand.four_of_a_kind).toMatchObject({
      name: '四条',
      level: 10,
      ownLevel: 1,
      inheritedFrom: 'three_of_a_kind',
      effectiveLevel: 10,
    });
    expect(byHand.straight_flush).toMatchObject({
      name: '同元素顺子',
      level: 15,
      ownLevel: 1,
      inheritedFrom: 'flush',
      effectiveLevel: 15,
    });
    expect(byHand.five_of_a_kind).toMatchObject({
      name: '五条',
      level: 10,
      ownLevel: 1,
      inheritedFrom: 'three_of_a_kind',
      effectiveLevel: 10,
    });

    const shareText = formatRunShareText(baseSummary);
    expect(shareText).toContain('三条 Lv.10');
    expect(shareText).toContain('同元素 Lv.15');
    expect(shareText).toContain('四条 Lv.10(承)');
    expect(shareText).toContain('同元素顺子 Lv.15(承)');
    expect(shareText).toContain('五条 Lv.10(承)');

    // 显式写入 Lv.1 与 5 杂墨海通玄 +1 叠加口径一致
    const fiveMiscInheritSummary: RunResultSummary = {
      ...baseSummary,
      wicks: fiveMiscWicks,
      manualLevels: {
        flush: 15,
        straight_flush: 1,
        three_of_a_kind: 10,
        four_of_a_kind: 1,
        five_of_a_kind: 1,
      },
    };
    const fiveMiscVm = computeRunMetricsView(fiveMiscInheritSummary);
    expect(fiveMiscVm.upgradedManuals).toHaveLength(5);
    expect(fiveMiscVm.upgradedManuals.find((m) => m.handType === 'straight_flush')).toMatchObject({
      level: 15,
      ownLevel: 1,
      inheritedFrom: 'flush',
      effectiveLevel: 16,
      tempLevelBonus: 1,
    });
    const fiveMiscShare = formatRunShareText(fiveMiscInheritSummary);
    expect(fiveMiscShare).toContain('同元素顺子 Lv.15+1(承)');
    expect(fiveMiscShare).toContain('四条 Lv.10+1(承)');
    expect(fiveMiscShare).toContain('五条 Lv.10+1(承)');

    // 全 Lv.1（无论是否 5 杂）仍返回空数组，不污染空态
    expect(computeRunMetricsView({ ...baseSummary, manualLevels: {} }).upgradedManuals).toEqual([]);
    expect(
      computeRunMetricsView({
        ...baseSummary,
        wicks: fiveMiscWicks,
        manualLevels: {
          high_card: 1,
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
      }).upgradedManuals,
    ).toEqual([]);

    // 2. HudUI Tab 构筑抽屉 DOM 渲染：完整展示全部 5 本诀谱、(承) 标记、5 杂 Lv.15+1(承) 及空态，且零英文枚举泄漏
    class InheritDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      children: InheritDomEl[] = [];
      parent: InheritDomEl | null = null;
      ownerDocument: InheritDomDoc;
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
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: InheritDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: InheritDomEl): InheritDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: InheritDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: InheritDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {
        // noop
      }
      removeEventListener(): void {
        // noop
      }
      findAll(pred: (el: InheritDomEl) => boolean): InheritDomEl[] {
        const out: InheritDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }

    class InheritDomDoc {
      defaultView = null;
      head: InheritDomEl;
      private byId = new Map<string, InheritDomEl>();
      constructor() {
        this.head = new InheritDomEl(this, 'head');
      }
      getElementById(id: string): InheritDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): InheritDomEl {
        const el = new InheritDomEl(this, tag);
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

    const HAND_ENUM_LEAK_RE =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind)\b/i;

    const doc = new InheritDomDoc();
    const hudRoot = new InheritDomEl(doc, 'div');
    const hud = new HudUI();
    hud.mount(hudRoot as unknown as HTMLElement);
    hud.toggleBuildDrawer(true);
    try {
      const baseHudState = {
        night: 15,
        remainingSeconds: 32,
        hp: 100,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 90,
        walkerId: 'lantern_bearer' as const,
        wicks: [{ id: 'wick_remnant_ember', sect: 'ember' as const, stacks: 0 }],
        manualLevels: {
          flush: 15,
          three_of_a_kind: 10,
        },
      };

      hud.update(baseHudState);
      const drawer = hudRoot.findAll((e) => e.classList.contains('iw-build-drawer'))[0]!;
      const manualNameNodes = drawer.findAll((e) => e.classList.contains('iw-drawer-manual-name'));
      expect(manualNameNodes).toHaveLength(5);

      const drawerText = drawer.allText();
      expect(drawerText).toContain('三条 Lv.10');
      expect(drawerText).toContain('同元素 Lv.15');
      expect(drawerText).toContain('四条 Lv.10(承)');
      expect(drawerText).toContain('同元素顺子 Lv.15(承)');
      expect(drawerText).toContain('五条 Lv.10(承)');
      expect(drawerText).not.toMatch(HAND_ENUM_LEAK_RE);

      const sfRow = manualNameNodes.find((n) => n.allText().includes('同元素顺子'))!.parent!;
      expect(sfRow.title).toContain('自身 Lv.1，继承「同元素」Lv.15');
      const fiveKindRow = manualNameNodes.find((n) => n.allText().includes('五条'))!.parent!;
      expect(fiveKindRow.title).toContain('自身 Lv.1，继承「三条」Lv.10');

      // 5 杂「墨海通玄」+ Lv.15 继承：清晰标注 Lv.15+1(承) 与 Lv.10+1(承)（与 ShopUI 口径一致）
      hud.update({
        ...baseHudState,
        wicks: fiveMiscWicks,
        manualLevels: {
          flush: 15,
          straight_flush: 1,
          three_of_a_kind: 10,
          four_of_a_kind: 1,
          five_of_a_kind: 1,
        },
      });
      const miscManualNodes = drawer.findAll((e) => e.classList.contains('iw-drawer-manual-name'));
      expect(miscManualNodes).toHaveLength(5);
      const miscDrawerText = drawer.allText();
      expect(miscDrawerText).toContain('三条 Lv.10+1');
      expect(miscDrawerText).toContain('同元素 Lv.15+1');
      expect(miscDrawerText).toContain('四条 Lv.10+1(承)');
      expect(miscDrawerText).toContain('同元素顺子 Lv.15+1(承)');
      expect(miscDrawerText).toContain('五条 Lv.10+1(承)');
      expect(miscDrawerText).not.toMatch(HAND_ENUM_LEAK_RE);
      const miscSfRow = miscManualNodes.find((n) => n.allText().includes('同元素顺子'))!.parent!;
      expect(miscSfRow.title).toContain('自身 Lv.1，继承「同元素」Lv.15');
      expect(miscSfRow.title).toContain('生效 Lv.16');

      // 全 Lv.1 空态文案（标准局与 5 杂局均不误显示升级行）
      hud.update({
        ...baseHudState,
        manualLevels: {},
      });
      expect(drawer.findAll((e) => e.classList.contains('iw-drawer-manual-name'))).toHaveLength(0);
      expect(drawer.allText()).toContain('全部牌型均为 Lv.1');

      hud.update({
        ...baseHudState,
        wicks: fiveMiscWicks,
        manualLevels: { flush: 1, three_of_a_kind: 1 },
      });
      expect(drawer.findAll((e) => e.classList.contains('iw-drawer-manual-name'))).toHaveLength(0);
      expect(drawer.allText()).toContain('全牌型基础 Lv.1（墨海通玄临时 +1 级）');

      // 主力牌型置顶排序：寒江客 + 霜灯芯构筑下同元素与继承来的同元素顺子均挂 ✦ 主力并置顶
      hud.update({
        ...baseHudState,
        walkerId: 'frost_wanderer',
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      });
      const sortedManualNodes = drawer.findAll((e) => e.classList.contains('iw-drawer-manual-name'));
      expect(sortedManualNodes).toHaveLength(5);
      expect(sortedManualNodes[0]!.allText()).toContain('同元素 Lv.15');
      expect(sortedManualNodes[0]!.allText()).toContain('✦ 主力');
    } finally {
      hud.destroy();
    }

    // 3. RunResultUI 结算页 DOM 同样完整渲染 5 本诀谱与 (承) 标记，无英文枚举泄漏
    const resultRoot = new InheritDomEl(doc, 'div');
    const resultUI = new RunResultUI();
    resultUI.mount(resultRoot as unknown as HTMLElement);
    try {
      resultUI.update(baseSummary);
      const resRows = resultRoot.findAll((e) => e.classList.contains('iw-drawer-row'));
      expect(resRows).toHaveLength(5);
      const resText = resultRoot.allText();
      expect(resText).toContain('三条 Lv.10');
      expect(resText).toContain('同元素 Lv.15');
      expect(resText).toContain('四条 Lv.10(承)');
      expect(resText).toContain('同元素顺子 Lv.15(承)');
      expect(resText).toContain('五条 Lv.10(承)');
      expect(resText).not.toMatch(HAND_ENUM_LEAK_RE);
    } finally {
      resultUI.destroy();
    }
  });

  it('[U2] HudUI 终夜墨海合拢加时：overtimeSeconds > 0 显示「合拢 +Ns」且保持 .is-urgent 脉冲，非加时态 100% 保持原样', () => {
    class OvertimeDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      children: OvertimeDomEl[] = [];
      parent: OvertimeDomEl | null = null;
      ownerDocument: OvertimeDomDoc;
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
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: OvertimeDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: OvertimeDomEl): OvertimeDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: OvertimeDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: OvertimeDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {
        // noop
      }
      removeEventListener(): void {
        // noop
      }
      findAll(pred: (el: OvertimeDomEl) => boolean): OvertimeDomEl[] {
        const out: OvertimeDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }

    class OvertimeDomDoc {
      defaultView = null;
      head: OvertimeDomEl;
      private byId = new Map<string, OvertimeDomEl>();
      constructor() {
        this.head = new OvertimeDomEl(this, 'head');
      }
      getElementById(id: string): OvertimeDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): OvertimeDomEl {
        const el = new OvertimeDomEl(this, tag);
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

    const doc = new OvertimeDomDoc();
    const hudRoot = new OvertimeDomEl(doc, 'div');
    const hud = new HudUI();
    hud.mount(hudRoot as unknown as HTMLElement);
    try {
      const baseState = {
        night: 20,
        maxNights: 20,
        hp: 100,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 120,
        walkerId: 'lantern_bearer' as const,
      };
      const timerEl = hudRoot.findAll((el) => el.classList.contains('iw-night-timer'))[0]!;
      expect(timerEl).toBeDefined();

      // 1. 刚进入墨海合拢加时 0.4s：立即显示「合拢 +1s」并维持 .is-urgent 红脉冲（绝不滞留 00:00 或 +0s）
      hud.update({
        ...baseState,
        remainingSeconds: 0,
        overtimeSeconds: 0.4,
      });
      expect(timerEl.textContent).toBe('合拢 +1s');
      expect(timerEl.classList.contains('is-urgent')).toBe(true);

      // 2. 加时持续至 12.2s：显示「合拢 +13s」并持续维持 .is-urgent 红脉冲
      hud.update({
        ...baseState,
        remainingSeconds: 0,
        overtimeSeconds: 12.2,
      });
      expect(timerEl.textContent).toBe('合拢 +13s');
      expect(timerEl.classList.contains('is-urgent')).toBe(true);

      // 3. 常规 remainingSeconds: 0（无 overtimeSeconds）：100% 保持原样 00:00 且无 .is-urgent
      hud.update({
        ...baseState,
        remainingSeconds: 0,
      });
      expect(timerEl.textContent).toBe('00:00');
      expect(timerEl.classList.contains('is-urgent')).toBe(false);

      // 4. 非正/非有限 overtimeSeconds（0 / -1 / NaN）：同样按常规非加时态处理
      for (const invalidOvertime of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        hud.update({
          ...baseState,
          remainingSeconds: 0,
          overtimeSeconds: invalidOvertime,
        });
        expect(timerEl.textContent).toBe('00:00');
        expect(timerEl.classList.contains('is-urgent')).toBe(false);
      }

      // 5. 常规最后 10 秒倒计时：保持 00:08 且触发 .is-urgent；常规 >10s 关闭 .is-urgent
      hud.update({
        ...baseState,
        remainingSeconds: 8,
      });
      expect(timerEl.textContent).toBe('00:08');
      expect(timerEl.classList.contains('is-urgent')).toBe(true);

      hud.update({
        ...baseState,
        remainingSeconds: 45,
      });
      expect(timerEl.textContent).toBe('00:45');
      expect(timerEl.classList.contains('is-urgent')).toBe(false);
    } finally {
      hud.destroy();
    }
  });
});
