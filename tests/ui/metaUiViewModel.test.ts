import { describe, expect, it } from 'vitest';
import type { WalkerId } from '../../src/sim/contracts';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  DEFAULT_LAMP_RANK_MODIFIERS,
  KEYBIND_CHEATSHEET,
  buildWalkerSelectCards,
  clampLampRank,
  computeRunMetricsView,
  getCumulativeLampModifiers,
  normalizeSeedInput,
  sanitizeAccessibilitySettings,
  type RunResultSummary,
} from '../../src/ui/metaUiViewModel';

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

    expect(cards).toHaveLength(6);

    const byId = Object.fromEntries(cards.map((c) => [c.walker.id, c]));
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
    expect(vm.upgradedManuals).toHaveLength(2);
    expect(vm.upgradedManuals[0]).toMatchObject({ name: '对子', level: 4 });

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
      screenShakeScale: Number.NaN,
      showDamageNumbers: false,
    });

    expect(sanitized).toEqual({
      masterVolume: 1,
      sfxVolume: 0,
      bgmEnabled: false,
      screenShakeScale: DEFAULT_ACCESSIBILITY_SETTINGS.screenShakeScale,
      showDamageNumbers: false,
    });

    expect(sanitizeAccessibilitySettings({ screenShakeScale: Infinity }).screenShakeScale).toBe(
      DEFAULT_ACCESSIBILITY_SETTINGS.screenShakeScale,
    );

    expect(KEYBIND_CHEATSHEET.length).toBeGreaterThanOrEqual(6);
    expect(KEYBIND_CHEATSHEET.some((k) => k.keys.includes('Space'))).toBe(true);
    expect(KEYBIND_CHEATSHEET.some((k) => k.keys.includes('Tab'))).toBe(true);
  });
});
