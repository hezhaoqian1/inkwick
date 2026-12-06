import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECTS } from '../../src/data/sects';
import {
  ALL_ARENA_MAP_IDS,
  ALL_ENEMY_AFFIXES,
  ARENA_MAPS,
  ENEMY_DEFS,
  FOLDING_FAN_ELITE_MIN_NIGHT,
  FOLDING_FAN_TELEGRAPH_SEC,
  FROST_GLAZE_SPEED_MULT,
  INK_FROG_LEAP_SEC,
  INK_FROG_TELEGRAPH_SEC,
  INKSTONE_SLAM_TELEGRAPH_SEC,
  INK_SEA_LORD_MAX_HP,
  LAMP10_BOSS_HP_MULT,
  LAMP7_BOSS_HP_MULT,
  LANTERN_GHOST_COUNTER_BLAST_BURN_SEC,
  LANTERN_GHOST_COUNTER_BLAST_HP_FRAC,
  LANTERN_GHOST_FUSE_SEC,
  MIDGAME_BREAKER_DURATION_SEC,
  MIDGAME_COUNTERPLAY_MIN_NIGHT,
  PAPER_JUDGE_MAX_HP,
  PAPER_KITE_ELITE_MIN_NIGHT,
  PAPER_KITE_TELEGRAPH_SEC,
  REFLECT_SILENCE_DURATION_SEC,
  SHADOW_UMBRELLA_SHIELD_HALF_RAD,
  SHALLOW_INK_SPEED_MULT,
  THOUSAND_LANTERNS_MAX_HP,
  WATCHMAN_GONG_TELEGRAPH_SEC,
  isFlyingEnemyKind,
  type ArenaMapMeta,
} from '../../src/sim/combat';
import { HAND_TYPES_ASCENDING, type ArenaMapId, type EnemyId } from '../../src/sim/contracts';
import { INITIAL_UNLOCKED_WICKS } from '../../src/sim/meta';
import {
  CODEX_STYLE_ELEMENT_ID,
  CodexModalUI,
  INKWICK_CODEX_CSS,
} from '../../src/ui/CodexModalUI';
import {
  ALL_ELEMENTAL_STATUS_IDS,
  buildAchievementCodex,
  buildBossAndArenaCodex,
  buildElementAndFusionCodex,
  buildHandCodexEntries,
  buildNightMarketCodex,
  buildSectAndSealCodex,
  filterEnemyCodexEntries,
  filterWickCodexEntries,
  formatSectSignatureHands,
  getSectWickCount,
} from '../../src/ui/codexViewModel';
import { UI_THEME } from '../../src/ui/styles';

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
    expect(bySect.misc).toBe('两对 / 葫芦 / 2+2常规融合');
    expect(codex.seals).toHaveLength(4);
    expect(codex.seals.map((s) => s.name)).toEqual(['金蜡', '朱砂', '琉璃', '墨封']);
    expect(codex.dualSectRuleSummary).toContain('最多同时装备 2 个');
  });

  it('filters all 43 wicks by pool (all/m1/dual/exclusive), sect (including dual secondarySect), keyword, and unlock set', () => {
    const allRes = filterWickCodexEntries();
    expect(allRes.entries).toHaveLength(43);
    expect(allRes.m1Count).toBe(10);
    expect(allRes.dualCount).toBe(6);
    expect(allRes.exclusiveCount).toBe(3);

    const m1Res = filterWickCodexEntries({ pool: 'm1' });
    expect(m1Res.entries).toHaveLength(10);

    const dualRes = filterWickCodexEntries({ pool: 'dual' });
    expect(dualRes.entries).toHaveLength(6);

    const exclusiveRes = filterWickCodexEntries({ pool: 'exclusive' });
    expect(exclusiveRes.entries.map((e) => e.wick.id)).toEqual([
      'wick_array_stake',
      'wick_trigram_core',
      'wick_bagua_lantern',
    ]);

    // 筛选霜门时应包含主属霜门(8) + 副属霜门的「并蒂·冰火盏」(1) = 9
    const frostRes = filterWickCodexEntries({ sect: 'frost' });
    expect(frostRes.entries).toHaveLength(9);
    expect(frostRes.entries.some((e) => e.wick.id === 'wick_dual_ember_frost')).toBe(true);

    // 关键字搜索
    const searchRes = filterWickCodexEntries({ query: '蒸汽爆' });
    expect(searchRes.entries.map((e) => e.wick.id)).toContain('wick_dual_ember_frost');

    // 传入 INITIAL_UNLOCKED_WICKS 时，直接按 unlockedSet.has(wick.id) 精确对齐 35/43！
    const initialPoolRes = filterWickCodexEntries({
      unlockedWickIds: new Set(INITIAL_UNLOCKED_WICKS),
    });
    expect(initialPoolRes.unlockedTotal).toBe(INITIAL_UNLOCKED_WICKS.length);
    expect(initialPoolRes.unlockedTotal).toBe(35);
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

  it('builds complete Night Market Codex (32 items + 8 weapons T1→T4 + 6 card packs + 5 manual packs = 51) with deterministic sorting', () => {
    const codex = buildNightMarketCodex();
    expect(codex.totalItems).toBe(32);
    expect(codex.totalWeapons).toBe(8);
    expect(codex.totalCardPacks).toBe(6);
    expect(codex.totalManualPacks).toBe(5);
    expect(codex.totalEntries).toBe(51);
    expect(codex.matchedCount).toBe(51);

    expect(codex.items).toHaveLength(32);
    expect(codex.weapons).toHaveLength(8);
    expect(codex.cardPacks).toHaveLength(6);
    expect(codex.manualPacks).toHaveLength(5);
    expect(codex.phaseSummaryText).toContain('初夜货架');
    expect(codex.phaseSummaryText).toContain('中夜秘市');
    expect(codex.phaseSummaryText).toContain('终夜藏珍');

    // 属性器物按 绝品 → 珍品 → 良品 → 凡品 降序排列，且同品阶按 minNight 升序
    const rarityOrder = { legendary: 0, rare: 1, uncommon: 2, common: 3 } as const;
    for (let i = 1; i < codex.items.length; i++) {
      const prev = codex.items[i - 1]!;
      const curr = codex.items[i]!;
      const prevRank = rarityOrder[prev.item.rarity];
      const currRank = rarityOrder[curr.item.rarity];
      expect(prevRank).toBeLessThanOrEqual(currRank);
      if (prevRank === currRank) {
        expect(prev.item.minNight ?? 1).toBeLessThanOrEqual(curr.item.minNight ?? 1);
      }
    }

    // 前 4 件必为绝品，使用暖灯火金强调色与「唯一持有」
    const topFour = codex.items.slice(0, 4);
    expect(topFour.every((e) => e.isLegendary && e.rarityLabel === '绝品')).toBe(true);
    expect(topFour.every((e) => e.accentColor === UI_THEME.lanternWarm)).toBe(true);
    expect(topFour.every((e) => e.limitLabel === '唯一持有')).toBe(true);
    expect(topFour[0]!.item.id).toBe('celestial_script_casket');
    expect(topFour[0]!.minNightLabel).toBe('第 9 夜起');
    expect(topFour[3]!.item.id).toBe('impermanence_mirror');
    expect(topFour[3]!.minNightLabel).toBe('第 10 夜起');

    // 验证四档品阶色值对齐 ShopUI
    const rareItem = codex.items.find((e) => e.item.rarity === 'rare')!;
    const uncommonItem = codex.items.find((e) => e.item.rarity === 'uncommon')!;
    const commonItem = codex.items.find((e) => e.item.rarity === 'common')!;
    expect(rareItem.accentColor).toBe('#9A6BB8');
    expect(uncommonItem.accentColor).toBe(UI_THEME.elements.frost);
    expect(commonItem.accentColor).toBe('#7A8E96');

    // 限持与不限件数文案
    const capped2 = codex.items.find((e) => e.item.maxOwned === 2)!;
    const unlimited = codex.items.find((e) => e.item.maxOwned === undefined)!;
    expect(capped2.limitLabel).toBe('限持 2 件');
    expect(unlimited.limitLabel).toBe('不限件数');
    expect(unlimited.minNightLabel).toBe('第 1 夜起');

    // 符牌包与秘籍卷轴格式化字段
    const treasury = codex.cardPacks.find((p) => p.pack.id === 'pack_imperial_treasury')!;
    expect(treasury.isLegendary).toBe(true);
    expect(treasury.pickSummary).toBe('4 选 2（全封蜡）');
    expect(treasury.affinitySectNames).toEqual(['全门派']);
    expect(treasury.minNightLabel).toBe('第 9 夜起');

    const stdPack = codex.cardPacks.find((p) => p.pack.id === 'pack_standard')!;
    expect(stdPack.pickSummary).toBe('3 选 1');
    expect(stdPack.affinitySectNames).toEqual([]);

    const highHandManual = codex.manualPacks.find((m) => m.pack.id === 'manual_high_hand')!;
    expect(highHandManual.pickSummary).toBe('3 选 1 · 每本 +2 级');
    expect(highHandManual.restrictionBadge).toBe('仅三条及以上大牌');
    expect(highHandManual.affinitySectNames).toEqual(['霜门', '雷门', '影门']);

    const doubleManual = codex.manualPacks.find((m) => m.pack.id === 'manual_double_scroll')!;
    expect(doubleManual.pickSummary).toBe('4 选 2 · +1 级');
    expect(doubleManual.restrictionBadge).toBe('非散牌构筑免散牌');
    expect(doubleManual.affinitySectNames).toEqual(['全门派']);

    const grandmaster = codex.manualPacks.find((m) => m.pack.id === 'manual_grandmaster_tome')!;
    expect(grandmaster.isLegendary).toBe(true);
    expect(grandmaster.pickSummary).toBe('4 选 2 · 每本 +2 级');
    expect(grandmaster.restrictionBadge).toBe('非散牌构筑免散牌');
  });

  it('filters Night Market Codex cleanly by section, rarity (6 exact legendaries), and keyword across all pools & weapon perks', () => {
    // 分区筛选
    const onlyItems = buildNightMarketCodex({ section: 'items' });
    expect(onlyItems.items).toHaveLength(32);
    expect(onlyItems.weapons).toHaveLength(0);
    expect(onlyItems.cardPacks).toHaveLength(0);
    expect(onlyItems.manualPacks).toHaveLength(0);
    expect(onlyItems.matchedCount).toBe(32);

    const onlyWeapons = buildNightMarketCodex({ section: 'weapons' });
    expect(onlyWeapons.items).toHaveLength(0);
    expect(onlyWeapons.weapons).toHaveLength(8);
    expect(onlyWeapons.cardPacks).toHaveLength(0);
    expect(onlyWeapons.manualPacks).toHaveLength(0);
    expect(onlyWeapons.matchedCount).toBe(8);

    const onlyPacks = buildNightMarketCodex({ section: 'packs' });
    expect(onlyPacks.cardPacks).toHaveLength(6);
    expect(onlyPacks.matchedCount).toBe(6);

    const onlyManuals = buildNightMarketCodex({ section: 'manuals' });
    expect(onlyManuals.manualPacks).toHaveLength(5);
    expect(onlyManuals.matchedCount).toBe(5);

    // 全局绝品筛选：精确命中 6 件绝品（4 属性器物 + 墨阁珍藏匣 + 宗师孤本，自动隐藏多阶兵刃）
    const allLegendaries = buildNightMarketCodex({ section: 'all', rarity: 'legendary' });
    expect(allLegendaries.matchedCount).toBe(6);
    expect(allLegendaries.items.map((e) => e.item.id)).toEqual([
      'celestial_script_casket',
      'crimson_alchemy_furnace',
      'jade_heart_pitcher',
      'impermanence_mirror',
    ]);
    expect(allLegendaries.weapons).toHaveLength(0);
    expect(allLegendaries.cardPacks.map((e) => e.pack.id)).toEqual(['pack_imperial_treasury']);
    expect(allLegendaries.manualPacks.map((e) => e.pack.id)).toEqual(['manual_grandmaster_tome']);

    // 显式切到兵刃分区时，即使选择品阶也保留兵刃展示（因兵刃横跨 T1–T4）
    const weaponsWithRarity = buildNightMarketCodex({ section: 'weapons', rarity: 'legendary' });
    expect(weaponsWithRarity.weapons).toHaveLength(8);
    expect(weaponsWithRarity.matchedCount).toBe(8);

    // 关键字搜索覆盖器物、兵刃高阶词条、符牌包、秘籍卷轴
    const qCasket = buildNightMarketCodex({ query: '天书金匣' });
    expect(qCasket.matchedCount).toBe(1);
    expect(qCasket.items[0]!.item.id).toBe('celestial_script_casket');

    const qTripleDart = buildNightMarketCodex({ query: '三连镖' });
    expect(qTripleDart.weapons.map((w) => w.spec.id)).toEqual(['talisman_dart']);
    expect(qTripleDart.matchedCount).toBe(1);

    const qTreasury = buildNightMarketCodex({ query: '墨阁珍藏匣' });
    expect(qTreasury.cardPacks.map((p) => p.pack.id)).toEqual(['pack_imperial_treasury']);
    expect(qTreasury.matchedCount).toBe(1);

    const qGrandmaster = buildNightMarketCodex({ query: '宗师孤本' });
    expect(qGrandmaster.manualPacks.map((m) => m.pack.id)).toEqual(['manual_grandmaster_tome']);
    expect(qGrandmaster.matchedCount).toBe(1);

    const qNone = buildNightMarketCodex({ query: '完全不存在的夜市关键字' });
    expect(qNone.matchedCount).toBe(0);
  });

  it('enforces strictly monotonic T1→T4 weapon damage and zero English enum leaks across all 51 Night Market entries + 40 wick synergyTags', () => {
    const codex = buildNightMarketCodex();
    const forbiddenEnumPattern =
      /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|melee|projectile|aura|orbit|hazard|standard|element_focused|straight_scroll|heavy_rank|wax_sealed|imperial_treasury|sect_codex|high_hand|double_scroll|grandmaster_tome|brush_edge|talisman_dart|lantern_flame|ink_bolt|bronze_bell|paper_umbrella|abacus_bead|incense_burner|high_card|two_pair|three_of_a_kind|full_house|four_of_a_kind|straight_flush|five_of_a_kind|gold_wax|cinnabar|glaze|ink_seal|undefined|null|NaN)\b/i;

    // 8 把兵刃 T1→T4 伤害严格单调递增
    expect(codex.weapons).toHaveLength(8);
    for (const w of codex.weapons) {
      expect(w.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4]);
      for (let i = 1; i < w.tiers.length; i++) {
        expect(w.tiers[i]!.damage).toBeGreaterThan(w.tiers[i - 1]!.damage);
      }
      for (const t of w.tiers) {
        expect(t.cooldownSec).toBeGreaterThan(0);
        expect(t.perk.trim().length).toBeGreaterThan(0);
        expect(t.perk).not.toMatch(/[a-zA-Z]{2,}/);
      }
      const weaponTexts = [
        w.spec.name,
        w.spec.roleTag,
        w.spec.shortEffect,
        w.spec.flavor,
        ...w.affinitySectNames,
        ...w.tiers.map((t) => t.perk),
      ];
      for (const text of weaponTexts) {
        expect(text).not.toMatch(forbiddenEnumPattern);
      }
    }

    // 32 属性器物零英文枚举泄漏
    for (const entry of codex.items) {
      const texts = [
        entry.item.name,
        entry.item.synergyTag ?? '',
        entry.item.shortEffect,
        entry.item.flavor,
        entry.rarityLabel,
        entry.minNightLabel,
        entry.limitLabel,
        ...entry.affinitySectNames,
        ...entry.item.pros,
        ...entry.item.cons,
      ];
      for (const text of texts) {
        expect(text).not.toMatch(forbiddenEnumPattern);
        expect(text).not.toMatch(/[a-zA-Z]{2,}/);
      }
    }

    // 6 符牌包零英文枚举泄漏
    for (const entry of codex.cardPacks) {
      const texts = [
        entry.pack.name,
        entry.pack.synergyTag,
        entry.pack.shortEffect,
        entry.pack.flavor,
        entry.rarityLabel,
        entry.minNightLabel,
        entry.pickSummary,
        ...entry.affinitySectNames,
      ];
      for (const text of texts) {
        expect(text).not.toMatch(forbiddenEnumPattern);
        expect(text).not.toMatch(/[a-zA-Z]{2,}/);
      }
    }

    // 5 秘籍卷轴零英文枚举泄漏
    for (const entry of codex.manualPacks) {
      const texts = [
        entry.pack.name,
        entry.pack.synergyTag,
        entry.pack.shortEffect,
        entry.pack.flavor,
        entry.rarityLabel,
        entry.minNightLabel,
        entry.pickSummary,
        entry.restrictionBadge ?? '',
        ...entry.affinitySectNames,
      ];
      for (const text of texts) {
        expect(text).not.toMatch(forbiddenEnumPattern);
        expect(text).not.toMatch(/[a-zA-Z]{2,}/);
      }
    }

    expect(codex.phaseSummaryText).not.toMatch(forbiddenEnumPattern);

    // 43 灯芯 synergyTag 全部非空且零英文枚举泄漏
    const allWicks = filterWickCodexEntries();
    expect(allWicks.entries).toHaveLength(43);
    for (const entry of allWicks.entries) {
      expect(entry.synergyTag.trim().length).toBeGreaterThan(0);
      expect(entry.synergyTag).not.toMatch(forbiddenEnumPattern);
      expect(entry.synergyTag).not.toMatch(/[a-zA-Z]{2,}/);
    }
  });

  it('mounts CodexModalUI with 6 tabs, renders Tab #5 Market & Tab #6 Achievements with live filtering/search, zero vw/vh, zero innerHTML, and zero English enum text', () => {
    class MockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      value = '';
      placeholder = '';
      disabled = false;
      dataset: Record<string, string> = {};
      children: MockEl[] = [];
      parent: MockEl | null = null;
      ownerDocument: MockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      private listeners = new Map<string, Array<(e: unknown) => void>>();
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
      get firstChild(): MockEl | null {
        return this.children[0] ?? null;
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
      addEventListener(type: string, handler: (e: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(handler);
        this.listeners.set(type, list);
      }
      dispatch(type: string, event: unknown = { target: this }): void {
        for (const handler of this.listeners.get(type) ?? []) {
          handler(event);
        }
      }
      findByClass(cls: string): MockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: MockEl) => boolean): MockEl[] {
        const res: MockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) {
          const sub = c.collectText();
          if (sub) parts.push(sub);
        }
        return parts.join(' ');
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
    const root = new MockEl(doc, 'div');
    const codexUI = new CodexModalUI();
    codexUI.mount(root as unknown as HTMLElement);

    // 1. 校验样式表零 vw / vh 单位 & 源码零 .innerHTML
    const styleEl = doc.getElementById(CODEX_STYLE_ELEMENT_ID);
    expect(styleEl).not.toBeNull();
    expect(styleEl!.textContent).toBe(INKWICK_CODEX_CSS);
    expect(INKWICK_CODEX_CSS).not.toMatch(/\d(?:\.\d+)?\s*(?:vw|vh)\b/i);

    const codexSource = readFileSync(
      resolve(process.cwd(), 'src/ui/CodexModalUI.ts'),
      'utf8',
    );
    const codexCodeOnly = codexSource
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(codexCodeOnly).not.toMatch(/\.innerHTML\b/);

    // 2. 校验 Tab #1 规则横幅更新为 5 种分品阶卷轴 + N8+ 中夜反制 + N8/10/11/13 中夜互斥双符灯文案
    codexUI.open('hands');
    const handsBanner = root.findByClass('iw-codex-rule-banner')!;
    expect(handsBanner.textContent).toContain('「秘籍卷轴」「大牌秘典」「宗师孤本」等 5 种分品阶卷轴');
    expect(handsBanner.textContent).toContain('第 8 夜起');
    expect(handsBanner.textContent).toContain('「反弹」精英');
    expect(handsBanner.textContent).toContain('3.5 秒');
    expect(handsBanner.textContent).toContain('「灯笼鬼」');
    expect(handsBanner.textContent).toContain('借火清场');
    expect(handsBanner.textContent).toContain('第 8/10/11/13 夜');
    expect(handsBanner.textContent).toContain('破军灯');
    expect(handsBanner.textContent).toContain('清街灯');
    expect(handsBanner.textContent).toContain('1.25×');
    expect(handsBanner.textContent).toContain('+22%');
    expect(handsBanner.textContent).not.toMatch(/\b(breaker|clearer|armorBreak|high_card)\b/);
    expect(handsBanner.textContent).not.toContain('16 墨三选一');

    // 3. 校验 7 个标签页完整渲染（含 Tab #6 首领与斗场、Tab #7 成就与卷宗）
    const tabsContainer = root.findByClass('iw-codex-tabs')!;
    const tabButtons = tabsContainer.findAll((el) => el.tagName === 'BUTTON');
    expect(tabButtons.map((b) => b.textContent)).toEqual([
      '牌型与诀谱 (10)',
      '元素与六大融合',
      '门派 2/3/5 与蜡封',
      '灯芯图鉴 (43)',
      '夜市图鉴 (51)',
      '首领敌谱与斗场',
      '成就与卷宗 (15)',
    ]);

    // 4. 校验 Tab #4 灯芯图鉴渲染 synergyTag 徽标、阵图师专属标签与「行者专属 (3)」筛选胶囊（且去除 M1 内部里程碑术语）
    codexUI.setTab('wicks');
    const poolButtons = root.findAll((el) => el.tagName === 'BUTTON' && Boolean(el.dataset.wickPool));
    expect(poolButtons.map((b) => b.textContent)).toEqual([
      '全部 (43)',
      '初阶常驻 (10)',
      '专属并蒂 (6)',
      '行者专属 (3)',
    ]);
    const wickSynergyPills = root.findAll((el) => el.classList.contains('iw-codex-synergy-pill'));
    expect(wickSynergyPills).toHaveLength(43);
    expect(wickSynergyPills.some((p) => p.textContent === '全场85折')).toBe(true);
    expect(wickSynergyPills.some((p) => p.textContent === '双门融合')).toBe(true);
    expect(wickSynergyPills.some((p) => p.textContent === '三才留桩')).toBe(true);
    expect(
      root.findAll((el) => el.classList.contains('iw-tip-pill') && el.textContent === '阵图师专属'),
    ).toHaveLength(3);

    const exclusivePoolBtn = poolButtons.find((b) => b.dataset.wickPool === 'exclusive')!;
    exclusivePoolBtn.dispatch('click');
    const filteredWickCards = root.findAll((el) => el.classList.contains('iw-codex-wick-card'));
    expect(filteredWickCards).toHaveLength(3);
    const filteredWickText = filteredWickCards.map((c) => c.collectText()).join(' ');
    expect(filteredWickText).toContain('落子灯');
    expect(filteredWickText).toContain('三才阵芯');
    expect(filteredWickText).toContain('八卦走马灯');
    // 复原至全部池以免干扰后续测试
    root.findAll((el) => el.tagName === 'BUTTON' && el.dataset.wickPool === 'all')[0]!.dispatch('click');

    // 5. 切入 Tab #5 「夜市图鉴 (51)」
    codexUI.open('market');
    const marketTabBtn = root
      .findByClass('iw-codex-tabs')!
      .findAll((el) => el.tagName === 'BUTTON')[4]!;
    expect(marketTabBtn.classList.contains('is-active')).toBe(true);

    const countBadge = root.findByClass('iw-codex-market-count')!;
    expect(countBadge.textContent).toBe('显示 51 / 51 条');

    const allMarketCards = root.findAll((el) => el.classList.contains('iw-codex-market-card'));
    // 32 属性器物 + 6 符牌包 + 5 秘籍卷轴 = 43 张卡片
    expect(allMarketCards).toHaveLength(43);
    const allWeaponCards = root.findAll((el) => el.classList.contains('iw-codex-weapon-card'));
    expect(allWeaponCards).toHaveLength(8);
    expect(root.findAll((el) => el.classList.contains('iw-codex-tier-cell'))).toHaveLength(32);

    // 校验 Tab #5 渲染 DOM 文本中零英文枚举泄漏且零 innerHTML 写入
    const marketBody = root.findByClass('iw-codex-body')!;
    expect(marketBody.findAll((el) => el.innerHTML.length > 0)).toHaveLength(0);
    const marketBodyText = marketBody.collectText();
    expect(marketBodyText).not.toMatch(
      /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|melee|projectile|aura|orbit|hazard|standard|element_focused|straight_scroll|heavy_rank|wax_sealed|imperial_treasury|sect_codex|high_hand|double_scroll|grandmaster_tome|brush_edge|talisman_dart|lantern_flame|ink_bolt|bronze_bell|paper_umbrella|abacus_bead|incense_burner|high_card|two_pair|three_of_a_kind|full_house|four_of_a_kind|straight_flush|five_of_a_kind|gold_wax|cinnabar|glaze|ink_seal|undefined|null|NaN)\b/i,
    );

    // 6. 点击「兵刃 T1–T4 (8)」分区筛选按钮：隐藏不适用的品阶筛选按钮并展示阶位说明，避免空点
    const weaponsBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.marketSection === 'weapons',
    )[0]!;
    weaponsBtn.dispatch('click');
    expect(root.findByClass('iw-codex-market-count')!.textContent).toBe('显示 8 / 51 条');
    expect(root.findAll((el) => el.classList.contains('iw-codex-weapon-card'))).toHaveLength(8);
    expect(root.findAll((el) => el.classList.contains('iw-codex-tier-cell'))).toHaveLength(32);
    expect(root.findAll((el) => el.classList.contains('iw-codex-market-card'))).toHaveLength(0);
    expect(
      root.findAll((el) => el.tagName === 'BUTTON' && Boolean(el.dataset.marketRarity)),
    ).toHaveLength(0);
    expect(root.findByClass('iw-codex-weapons-tier-note')?.textContent).toBe(
      '兵刃按 T1–T4 合成升阶，不按品阶区分',
    );

    // 7. 切回「全部 (51)」恢复 5 枚品阶按钮，点击「绝品」品阶筛选按钮 -> 精确展示 6 件绝品
    const allSecBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.marketSection === 'all',
    )[0]!;
    allSecBtn.dispatch('click');
    expect(
      root.findAll((el) => el.tagName === 'BUTTON' && Boolean(el.dataset.marketRarity)),
    ).toHaveLength(5);
    expect(root.findByClass('iw-codex-weapons-tier-note')).toBeNull();
    const legendaryBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.marketRarity === 'legendary',
    )[0]!;
    legendaryBtn.dispatch('click');

    expect(root.findByClass('iw-codex-market-count')!.textContent).toBe('显示 6 / 51 条');
    const legendaryCards = root.findAll(
      (el) =>
        el.classList.contains('iw-codex-market-card') && el.classList.contains('is-legendary'),
    );
    expect(legendaryCards).toHaveLength(6);
    expect(root.findAll((el) => el.classList.contains('iw-codex-weapon-card'))).toHaveLength(0);
    const legendaryText = root.findByClass('iw-codex-market-results')!.collectText();
    for (const name of ['天书金匣', '百劫丹炉', '冰心玉壶', '无常玄镜', '墨阁珍藏匣', '宗师孤本']) {
      expect(legendaryText).toContain(name);
    }

    // 8. 在搜索框输入关键字触发 input：保持同一个 input 节点实例不销毁，并实时更新结果与空状态
    const allRarityBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.marketRarity === 'all',
    )[0]!;
    allRarityBtn.dispatch('click');
    const searchInput = root.findByClass('iw-codex-search')!;
    searchInput.value = '三连镖';
    searchInput.dispatch('input');

    // input DOM 引用保持不变（避免输入丢焦点）
    expect(root.findByClass('iw-codex-search')).toBe(searchInput);
    expect(root.findByClass('iw-codex-market-count')!.textContent).toBe('显示 1 / 51 条');
    expect(root.findByClass('iw-codex-market-results')!.collectText()).toContain('符镖');

    // 空结果提示
    searchInput.value = '查无此物关键字';
    searchInput.dispatch('input');
    expect(root.findByClass('iw-codex-market-count')!.textContent).toBe('显示 0 / 51 条');
    expect(root.findByClass('iw-codex-market-empty')!.textContent).toBe(
      '未找到匹配的夜市商品，请调整筛选条件。',
    );

    // 8.5 切入 Tab #6 「首领敌谱与斗场」：验证三首领 + 三斗场 + 三符灯渲染、动态张数标题及灯阶 1–6 / 7–9 / 10 实时血量与变招切换
    codexUI.open('bosses_arenas');
    expect(root.findAll((el) => el.classList.contains('iw-codex-boss-card'))).toHaveLength(3);
    const arenaCards = root.findAll((el) => el.classList.contains('iw-codex-arena-card'));
    expect(arenaCards).toHaveLength(3);
    expect(arenaCards.map((c) => c.dataset.arenaId)).toEqual([
      'courtyard',
      'winding_pavilion',
      'bamboo_grove',
    ]);
    const bambooCard = arenaCards.find((c) => c.dataset.arenaId === 'bamboo_grove')!;
    expect(bambooCard.collectText()).toContain('墨竹寒庭');
    expect(bambooCard.collectText()).toContain('6 簇六向寒竹掩体');
    expect(bambooCard.collectText()).toContain('4 条霜径加速带');
    expect(bambooCard.collectText()).toContain(`${Math.round(FROST_GLAZE_SPEED_MULT * 100)}%`);
    const bambooIconHtml = bambooCard
      .findAll((el) => el.innerHTML.length > 0)
      .map((el) => el.innerHTML)
      .join('');
    expect(bambooIconHtml).toContain('#63B8D6');
    expect(bambooIconHtml).toContain('#65C59A');
    expect(bambooIconHtml).toContain('#7DD0EC');
    const stdBossArenaText = root.findByClass('iw-codex-body')!.collectText();
    expect(stdBossArenaText).toContain('斗场地形格局（3 张');
    expect(stdBossArenaText).not.toContain('两大斗场');
    expect(root.findAll((el) => el.classList.contains('iw-codex-mech-card'))).toHaveLength(3);
    expect(root.findAll((el) => el.classList.contains('iw-codex-boss-variant') && el.classList.contains('is-active'))).toHaveLength(0);
    expect(stdBossArenaText).toContain(
      PAPER_JUDGE_MAX_HP.toLocaleString('en-US'),
    );

    // 点击「灯阶 7–9 · 高灯变招」
    const highLampBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.bossLampBand === 'high_lamp',
    )[0]!;
    highLampBtn.dispatch('click');
    expect(
      root.findAll((el) => el.classList.contains('iw-codex-boss-variant') && el.classList.contains('is-active')),
    ).toHaveLength(3);
    const highLampText = root.findByClass('iw-codex-body')!.collectText();
    expect(highLampText).toContain(Math.round(PAPER_JUDGE_MAX_HP * LAMP7_BOSS_HP_MULT).toLocaleString('en-US'));
    expect(highLampText).toContain(Math.round(THOUSAND_LANTERNS_MAX_HP * LAMP7_BOSS_HP_MULT).toLocaleString('en-US'));
    expect(highLampText).toContain(Math.round(INK_SEA_LORD_MAX_HP * LAMP7_BOSS_HP_MULT).toLocaleString('en-US'));
    expect(highLampText).toContain('朱笔勾决');
    expect(highLampText).toContain('走马轮灯');
    expect(highLampText).toContain('墨印裂界');
    expect(highLampText).toContain('曲水墨庭');
    expect(highLampText).toContain('墨竹寒庭');
    expect(highLampText).not.toMatch(
      /\b(paper_judge|thousand_lantern_pavilion|thousand_lanterns|ink_sea_lord|courtyard|winding_pavilion|bamboo_grove|bamboo_clump|frost_glaze|high_lamp|eternal_night|undefined|null|NaN)\b/i,
    );

    // 点击「灯阶 10 · 墨海永夜」
    const eternalBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.bossLampBand === 'eternal_night',
    )[0]!;
    eternalBtn.dispatch('click');
    const eternalText = root.findByClass('iw-codex-body')!.collectText();
    expect(eternalText).toContain(Math.round(INK_SEA_LORD_MAX_HP * LAMP10_BOSS_HP_MULT).toLocaleString('en-US'));
    expect(eternalText).toContain('三阶吞噬 +25%');

    // 9. 切入 Tab #7 「成就与卷宗 (15)」：验证未传入存档时优雅展示全部 15 项，传入存档后渲染进度条、生涯卷宗、7 行者灯阶与不丢焦搜索
    codexUI.open('achievements');
    expect(root.findByClass('iw-codex-ach-count')!.textContent).toBe('显示 15 / 15 项');
    expect(root.findAll((el) => el.classList.contains('iw-codex-ach-card'))).toHaveLength(15);
    expect(root.findAll((el) => el.classList.contains('iw-codex-dossier-card'))).toHaveLength(0);

    codexUI.update({
      unlockedAchievementIds: new Set(['ach_first_fusion', 'ach_survive_night_5', 'ach_defeat_night_7_boss']),
      lifetimeStats: {
        totalRuns: 10,
        totalVictories: 2,
        totalNightsCleared: 95,
        totalKills: 7200,
        totalFrozenEnemies: 64,
        totalCardsCast: 820,
        totalFusionsTriggered: 12,
        totalCardsBurned: 44,
        highestSingleScore: 76500,
        highestNightReached: 20,
      },
      highestClearedLampByWalker: {
        lantern_bearer: 5,
        book_burner: 2,
      },
    });

    expect(root.findAll((el) => el.classList.contains('iw-codex-dossier-card'))).toHaveLength(5);
    expect(root.findAll((el) => el.classList.contains('iw-codex-walker-lamp-pill'))).toHaveLength(7);
    expect(
      root.findAll((el) => el.classList.contains('iw-codex-ach-card') && el.classList.contains('is-unlocked')),
    ).toHaveLength(3);
    const achBodyText = root.findByClass('iw-codex-body')!.collectText();
    expect(achBodyText).toContain('成就达成进度：3 / 15 项（20%）');
    expect(achBodyText).toContain('跨局累计冻结 64 / 100');
    expect(achBodyText).toContain('历史最高单发 76,500 / 100,000');
    expect(achBodyText).toContain('解锁行者 · 寒江客');
    expect(achBodyText).toContain('解锁行者 · 阵图师');
    expect(achBodyText).toContain('解锁兵刃 · 算盘珠');
    expect(achBodyText).not.toMatch(
      /\b(milestone|walker|wick|mastery|lantern_bearer|book_burner|frost_wanderer|thunder_disciple|faceless_actor|gambler|formation_master|abacus_bead|incense_burner|undefined|null|NaN)\b/i,
    );

    // 分类筛选：切至「行者解锁 (6)」
    const walkerCatBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.achievementCategory === 'walker',
    )[0]!;
    walkerCatBtn.dispatch('click');
    expect(root.findByClass('iw-codex-ach-count')!.textContent).toBe('显示 6 / 15 项');
    expect(root.findAll((el) => el.classList.contains('iw-codex-ach-card'))).toHaveLength(6);

    // 切回「全部 (15)」并使用搜索框：保持同一 input 节点不丢焦
    const allCatBtn = root.findAll(
      (el) => el.tagName === 'BUTTON' && el.dataset.achievementCategory === 'all',
    )[0]!;
    allCatBtn.dispatch('click');
    const achSearch = root.findByClass('iw-codex-search')!;
    achSearch.value = '算盘珠';
    achSearch.dispatch('input');
    expect(root.findByClass('iw-codex-search')).toBe(achSearch);
    expect(root.findByClass('iw-codex-ach-count')!.textContent).toBe('显示 1 / 15 项');
    expect(root.findByClass('iw-codex-ach-results')!.collectText()).toContain('二气相合');

    codexUI.destroy();
  });

  it('builds Achievement & Lifetime Dossier viewmodel (15 achievements, 4 categories, cross-run progress capping, zero English enums)', () => {
    const base = buildAchievementCodex();
    expect(base.totalCount).toBe(15);
    expect(base.matchedCount).toBe(15);
    expect(base.unlockedCount).toBe(0);
    expect(base.completionPct).toBe(0);
    expect(base.categoryCounts).toEqual({
      milestone: 2,
      walker: 6,
      wick: 5,
      mastery: 2,
    });
    expect(base.dossierCards).toEqual([]);
    expect(base.walkerLampBadges).toEqual([]);

    const withSave = buildAchievementCodex({
      unlockedAchievementIds: new Set(['ach_freeze_100_enemies', 'ach_first_fusion']),
      lifetimeStats: {
        totalRuns: 8,
        totalVictories: 2,
        totalNightsCleared: 70,
        totalKills: 5100,
        totalFrozenEnemies: 40, // 已解锁时进度条应钳至 100/100（100%）
        totalCardsCast: 600,
        totalFusionsTriggered: 5,
        totalCardsBurned: 30,
        highestSingleScore: 55000,
        highestNightReached: 14,
      },
      highestClearedLampByWalker: {
        lantern_bearer: 3,
      },
    });
    expect(withSave.unlockedCount).toBe(2);
    expect(withSave.completionPct).toBe(13);
    const freezeEntry = withSave.entries.find((e) => e.achievement.id === 'ach_freeze_100_enemies')!;
    expect(freezeEntry.unlocked).toBe(true);
    expect(freezeEntry.progress).toEqual({
      current: 100,
      target: 100,
      ratio: 1,
      label: '跨局累计冻结 100 / 100',
    });
    const score100k = withSave.entries.find((e) => e.achievement.id === 'ach_score_100k')!;
    expect(score100k.unlocked).toBe(false);
    expect(score100k.progress?.ratio).toBeCloseTo(0.55, 4);

    // 边界校验：抵达第 20 夜但未击败 Boss（未达成 ach_clear_night_20）时进度条严格不满 100%，并给出清晰「待通关破晓」提示
    const diedAtNight20 = buildAchievementCodex({
      unlockedAchievementIds: new Set<string>(),
      lifetimeStats: {
        totalRuns: 3,
        totalVictories: 0,
        totalNightsCleared: 19,
        totalKills: 1900,
        totalFrozenEnemies: 20,
        totalCardsCast: 150,
        totalFusionsTriggered: 2,
        totalCardsBurned: 8,
        highestSingleScore: 50000,
        highestNightReached: 20,
      },
    });
    const clear20 = diedAtNight20.entries.find((e) => e.achievement.id === 'ach_clear_night_20')!;
    expect(clear20.unlocked).toBe(false);
    expect(clear20.progress?.ratio).toBeLessThan(1);
    expect(clear20.progress?.label).toBe('已抵第 20 夜（待通关破晓）');
    const boss7 = diedAtNight20.entries.find((e) => e.achievement.id === 'ach_defeat_night_7_boss')!;
    expect(boss7.unlocked).toBe(false);
    expect(boss7.progress?.ratio).toBeLessThan(1);
    expect(boss7.progress?.label).toBe('已抵第 7 夜（待击败纸面判官）');

    // 全 14 项成就文案与奖励胶囊严格零英文枚举泄漏，且五更不灭明确展示「解锁牌组 · 蜡印残帙」
    const surviveNight5 = withSave.entries.find((e) => e.achievement.id === 'ach_survive_night_5')!;
    expect(surviveNight5.rewards.map((r) => r.label)).toEqual([
      '解锁兵刃 · 香炉',
      '解锁牌组 · 蜡印残帙',
    ]);
    const deckSearch = buildAchievementCodex({ query: '蜡印残帙' });
    expect(deckSearch.matchedCount).toBe(1);
    expect(deckSearch.entries[0]!.achievement.id).toBe('ach_survive_night_5');

    const forbidden =
      /\b(milestone|walker|wick|mastery|lantern_bearer|book_burner|frost_wanderer|thunder_disciple|faceless_actor|gambler|abacus_bead|incense_burner|standard_40|wax_sealed_32|undefined|null|NaN)\b/i;
    for (const entry of withSave.entries) {
      const texts = [
        entry.achievement.name,
        entry.achievement.description,
        entry.categoryLabel,
        entry.progress?.label ?? '',
        ...entry.rewards.map((r) => `${r.label} ${r.detailTitle ?? ''}`),
      ];
      for (const t of texts) {
        expect(t).not.toMatch(forbidden);
      }
    }

    // 牌型页筹/倍徽章严守单行不折行
    expect(INKWICK_CODEX_CSS).toContain('.iw-codex-hand-top .iw-chip-badge');
    expect(INKWICK_CODEX_CSS).toContain('white-space: nowrap');
  });

  it('N8+ 成牌破反卡面与图鉴联动：5 枚核心配合灯芯与「对子」牌型条目准确提示第 8 夜起沉默反弹精英 3.5 秒且零英文枚举泄漏', () => {
    const reflectSynergyWickIds = [
      'wick_heaven_drum',
      'wick_coil_lantern',
      'wick_twin_channel',
      'wick_double_echo',
      'wick_quick_draw',
    ] as const;
    const allWicks = filterWickCodexEntries().entries;
    for (const id of reflectSynergyWickIds) {
      const entry = allWicks.find((e) => e.wick.id === id)!;
      expect(entry).toBeDefined();
      expect(entry.wick.shortEffect.length).toBeLessThanOrEqual(16);
      expect(entry.wick.description).toContain('第 8 夜起');
      expect(entry.wick.description).toContain('「反弹」精英');
      expect(entry.wick.description).toContain('3.5 秒');
      expect(entry.wick.description).not.toMatch(/\b(high_card|pair|reflecting|lantern_ghost|undefined|null)\b/i);
    }

    const pairEntry = buildHandCodexEntries().find((h) => h.handType === 'pair')!;
    expect(pairEntry.description).toContain('第 8 夜起');
    expect(pairEntry.description).toContain('「反弹」精英');
    expect(pairEntry.description).toContain('3.5 秒');
    expect(pairEntry.description).not.toMatch(/\b(high_card|pair|reflecting)\b/i);
  });

  it('builds Boss & Arena Codex from single-source combat constants across Lamp 1–6 / 7–9 / 10 bands with zero English enum leaks', () => {
    const std = buildBossAndArenaCodex('standard');
    const high = buildBossAndArenaCodex('high_lamp');
    const eternal = buildBossAndArenaCodex('eternal_night');

    expect(std.totalMajorEntries).toBe(3 + ALL_ARENA_MAP_IDS.length);
    expect(std.highLampActive).toBe(false);
    expect(std.bossHpMult).toBe(1);
    expect(std.bosses.map((b) => b.scaledMaxHp)).toEqual([
      PAPER_JUDGE_MAX_HP,
      THOUSAND_LANTERNS_MAX_HP,
      INK_SEA_LORD_MAX_HP,
    ]);
    expect(std.bosses.map((b) => b.singleCastCapDamage)).toEqual([
      Math.max(1, Math.floor(PAPER_JUDGE_MAX_HP * 0.35)),
      Math.max(1, Math.floor(THOUSAND_LANTERNS_MAX_HP * 0.35)),
      Math.max(1, Math.floor(INK_SEA_LORD_MAX_HP * 0.35)),
    ]);

    expect(high.highLampActive).toBe(true);
    expect(high.bossHpMult).toBe(LAMP7_BOSS_HP_MULT);
    expect(high.bossDamageMult).toBe(1.2);
    expect(high.bossAttackRateMult).toBe(1.15);
    expect(high.bosses.every((b) => b.highLampActive)).toBe(true);
    expect(high.bosses.map((b) => b.scaledMaxHp)).toEqual([
      Math.round(PAPER_JUDGE_MAX_HP * LAMP7_BOSS_HP_MULT),
      Math.round(THOUSAND_LANTERNS_MAX_HP * LAMP7_BOSS_HP_MULT),
      Math.round(INK_SEA_LORD_MAX_HP * LAMP7_BOSS_HP_MULT),
    ]);

    expect(eternal.highLampActive).toBe(true);
    expect(eternal.bossHpMult).toBe(LAMP10_BOSS_HP_MULT);
    expect(eternal.bossDamageMult).toBe(1.35);
    expect(eternal.bossPhase3SpeedMult).toBe(1.25);
    // 严格对齐 CombatSim/bosses.ts Math.floor(maxHp * 0.35)：灯阶 10 纸面判官 20,925 × 0.35 = 7,323.75 -> 7,323
    expect(eternal.bosses[0]!.scaledMaxHp).toBe(20_925);
    expect(eternal.bosses[0]!.singleCastCapDamage).toBe(7_323);
    expect(eternal.bosses[2]!.scaledMaxHp).toBe(
      Math.round(INK_SEA_LORD_MAX_HP * LAMP10_BOSS_HP_MULT),
    );
    // 精准核验实机机制措辞（纸面判官脚下迟爆、千灯阁四柱反转、初夜纸灯无冲刺穿圈）
    expect(high.bosses[0]!.highLampVariantDetail).toContain('行者脚下');
    expect(high.bosses[1]!.highLampVariantDetail).toContain('反转旋向');
    expect(high.bosses[2]!.highLampVariantDetail).toContain('躲入安全区');
    expect(std.mechanics[0]!.summary).toContain('近距出成牌');
    expect(std.mechanics[0]!.summary).not.toContain('冲刺穿圈');
    expect(std.mechanics[2]!.summary).toContain('冲刺穿圈');

    // 全斗场地形单源校验（三图齐备）
    expect(std.arenas).toHaveLength(ALL_ARENA_MAP_IDS.length);
    expect(std.arenas).toHaveLength(3);
    const wp = std.arenas.find((a) => a.id === 'winding_pavilion')!;
    expect(wp.name).toBe(ARENA_MAPS.winding_pavilion.nameZh);
    expect(wp.dimensionsLabel).toBe(
      `${ARENA_MAPS.winding_pavilion.config.width}×${ARENA_MAPS.winding_pavilion.config.height}`,
    );
    expect(wp.ruleSummary).toContain(`${Math.round(SHALLOW_INK_SPEED_MULT * 100)}%`);
    const bg = std.arenas.find((a) => a.id === 'bamboo_grove')!;
    expect(bg.name).toBe(ARENA_MAPS.bamboo_grove.nameZh);
    expect(bg.dimensionsLabel).toBe(
      `${ARENA_MAPS.bamboo_grove.config.width}×${ARENA_MAPS.bamboo_grove.config.height}`,
    );
    expect(bg.accentColor).toBe('#63B8D6');
    expect(bg.isDefault).toBe(false);
    expect(bg.ruleSummary).toContain('6 簇六向寒竹掩体');
    expect(bg.ruleSummary).toContain('4 条霜径加速带');
    expect(bg.ruleSummary).toContain(`${Math.round(FROST_GLAZE_SPEED_MULT * 100)}%`);
    expect(bg.tacticalTip).toContain('六簇寒竹');
    expect(bg.tacticalTip).toContain('霜径');
    expect(std.mechanics).toHaveLength(3);

    // 夜域墨灵敌谱（全 10 敌种单源对齐 ENEMY_DEFS / waves / arenaMaps + 灯阶 1–6 / 7–9 / 10 实时换算）
    const allEnemyIds = Object.keys(ENEMY_DEFS) as EnemyId[];
    expect(std.enemies).toHaveLength(allEnemyIds.length);
    expect(std.enemies).toHaveLength(10);
    expect(new Set(std.enemies.map((e) => e.id))).toEqual(new Set(allEnemyIds));
    // 按登场夜升序排布（第 1 夜 -> 第 6 夜）
    for (let i = 1; i < std.enemies.length; i++) {
      expect(std.enemies[i]!.debutNight).toBeGreaterThanOrEqual(std.enemies[i - 1]!.debutNight);
    }
    const frog = std.enemies.find((e) => e.id === 'ink_frog')!;
    expect(frog).toMatchObject({
      name: ENEMY_DEFS.ink_frog.nameZh,
      debutNight: 1,
      isFlying: false,
      terrainTag: '跃扑无视地形',
      baseHp: ENEMY_DEFS.ink_frog.baseHp,
      baseSpeed: ENEMY_DEFS.ink_frog.baseSpeed,
      scaledSpeed: ENEMY_DEFS.ink_frog.baseSpeed,
      speedScaled: false,
      isNewRoster: true,
    });
    expect(frog.behaviorSummary).toContain(`${INK_FROG_TELEGRAPH_SEC}s`);
    expect(frog.behaviorSummary).toContain(`${INK_FROG_LEAP_SEC}s`);

    const fan = std.enemies.find((e) => e.id === 'folding_fan')!;
    expect(fan).toMatchObject({
      name: ENEMY_DEFS.folding_fan.nameZh,
      debutNight: 2,
      isFlying: isFlyingEnemyKind('folding_fan'),
      terrainTag: '浮空 · 无视地形',
      baseHp: ENEMY_DEFS.folding_fan.baseHp,
      baseSpeed: ENEMY_DEFS.folding_fan.baseSpeed,
      isNewRoster: true,
    });
    expect(fan.behaviorSummary).toContain(`${FOLDING_FAN_TELEGRAPH_SEC}s`);
    expect(fan.behaviorSummary).toContain(`第 ${FOLDING_FAN_ELITE_MIN_NIGHT} 夜`);

    // 灯阶 7–9 & 灯阶 10 实时敌速 +10%、双词缀 35% 与永夜血量 ×1.40 换算
    expect(std.enemyMoveSpeedMult).toBe(1);
    expect(std.dualAffixEliteRatePct).toBe(0);
    expect(high.enemyMoveSpeedMult).toBe(1.1);
    expect(high.enemyProjectileSpeedMult).toBe(1.12);
    expect(high.dualAffixEliteRatePct).toBe(35);
    expect(eternal.enemyHpNightGrowthFactor).toBe(1.4);
    const highFrog = high.enemies.find((e) => e.id === 'ink_frog')!;
    expect(highFrog.speedScaled).toBe(true);
    expect(highFrog.scaledSpeed).toBe(Math.round(ENEMY_DEFS.ink_frog.baseSpeed * 1.1));
    const highFan = high.enemies.find((e) => e.id === 'folding_fan')!;
    expect(highFan.scaledSpeed).toBe(Math.round(ENEMY_DEFS.folding_fan.baseSpeed * 1.1));

    // 职责分类筛选（3 + 3 + 4 = 10）
    expect(filterEnemyCodexEntries(std.enemies, 'all')).toHaveLength(10);
    expect(filterEnemyCodexEntries(std.enemies, 'melee_rush')).toHaveLength(3);
    expect(filterEnemyCodexEntries(std.enemies, 'ranged_air')).toHaveLength(3);
    expect(filterEnemyCodexEntries(std.enemies, 'special_support')).toHaveLength(4);

    // 四大精英词缀单源对齐 ALL_ENEMY_AFFIXES、CombatSim 实机数值与战内头标「疾/韧/裂/反」
    expect(std.eliteFirstNight).toBe(4);
    expect(std.standardDualAffixFirstNight).toBe(9);
    expect(std.eliteAffixes.map((a) => a.id)).toEqual([...ALL_ENEMY_AFFIXES]);
    expect(std.eliteAffixes.map((a) => a.name)).toEqual(['疾行', '坚韧', '分裂', '反弹']);
    expect(std.eliteAffixes.map((a) => a.headGlyph)).toEqual(['疾', '韧', '裂', '反']);
    expect(std.eliteRuleSummary).toContain('第 9 夜起现双词缀');
    expect(std.eliteRuleSummary).toContain('全夜精英率 +10%');
    expect(std.eliteRuleSummary).not.toContain('灯阶 7 起解锁双词缀');
    expect(high.eliteRuleSummary).toContain('全夜精英率 +10%');
    expect(high.eliteRuleSummary).toContain('第 5 夜起双词缀保底 35%');
    const reflecting = std.eliteAffixes.find((a) => a.id === 'reflecting')!;
    expect(reflecting.name).toBe('反弹');
    expect(reflecting.effectSummary).toContain(`${REFLECT_SILENCE_DURATION_SEC}s`);
    expect(reflecting.effectSummary).toContain(`${MIDGAME_BREAKER_DURATION_SEC}s`);
    expect(reflecting.effectSummary).toContain('沉默反弹');
    expect(reflecting.effectSummary).not.toContain('反伤');
    const resilient = std.eliteAffixes.find((a) => a.id === 'resilient')!;
    expect(resilient.name).toBe('坚韧');
    expect(resilient.effectSummary).toContain('80%');
    expect(resilient.counterplayTip).toContain('暴击');
    expect(resilient.counterplayTip).toContain('坚韧直伤减免');
    const swift = std.eliteAffixes.find((a) => a.id === 'swift')!;
    expect(swift.effectSummary).toContain('40%');
    expect(swift.effectSummary).toContain('25%');

    // 严守 §7：CSS 三列斗场格局、零 vw/vh、零红橙边框与零英文枚举泄漏
    expect(INKWICK_CODEX_CSS).toMatch(
      /\.iw-codex-arena-grid\s*\{[^}]*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(INKWICK_CODEX_CSS).toMatch(/\.iw-codex-arena-head\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(INKWICK_CODEX_CSS).not.toMatch(/\d+(vw|vh)\b/i);
    expect(INKWICK_CODEX_CSS).not.toMatch(/#(?:C8412D|E03A2E|FF3322)/i);
    const allVisible = [
      std.lampBandTitle,
      std.lampBandSummary,
      high.lampBandSummary,
      eternal.lampBandSummary,
      std.enemyLampScalingSummary,
      high.enemyLampScalingSummary,
      eternal.enemyLampScalingSummary,
      std.eliteRuleSummary,
      high.eliteRuleSummary,
      eternal.eliteRuleSummary,
      ...eternal.bosses.flatMap((b) => [
        b.name,
        b.phaseThresholdsText,
        b.exposeWindowText,
        ...b.regularPatterns,
        b.highLampVariantTitle,
        b.highLampVariantDetail,
        b.prepAdvice,
      ]),
      ...std.arenas.flatMap((a) => [a.name, a.subtitle, a.ruleSummary, a.tacticalTip, ...a.tags]),
      ...std.mechanics.flatMap((m) => [m.name, m.nightsLabel, m.summary]),
      ...eternal.enemies.flatMap((e) => [
        e.name,
        e.debutLabel,
        e.roleTag,
        e.terrainTag ?? '',
        e.inkDropRangeLabel,
        e.behaviorSummary,
        e.counterplayTip,
      ]),
      ...std.eliteAffixes.flatMap((a) => [
        a.name,
        a.headGlyph,
        a.shortBadge,
        a.effectSummary,
        a.counterplayTip,
      ]),
    ].join(' ');
    expect(allVisible).not.toMatch(
      /\b(paper_judge|thousand_lantern_pavilion|thousand_lanterns|ink_sea_lord|courtyard|winding_pavilion|bamboo_grove|bamboo_clump|frost_glaze|high_lamp|eternal_night|stone_pillar|shallow_ink|ink_spirit|ink_frog|crow_flock|paper_kite|folding_fan|talisman_doll|lantern_ghost|shadow_umbrella|inkstone_golem|night_watchman|melee_rush|ranged_air|special_support|swift|resilient|splitting|reflecting|undefined|null|NaN)\b/i,
    );
  });

  it('CodexModalUI Tab #6 渲染全 10 种夜域墨灵敌谱、新敌角标、职责筛选（保滚动位置）与灯阶换算联动', () => {
    class EnemyMockEl {
      tagName: string;
      private _className = '';
      id = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      value = '';
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      children: EnemyMockEl[] = [];
      parent: EnemyMockEl | null = null;
      ownerDocument: EnemyMockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      listeners = new Map<string, ((e: unknown) => void)[]>();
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
      constructor(doc: EnemyMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      getAttribute(k: string): string | null {
        return this.attrs.get(k) ?? null;
      }
      appendChild(child: EnemyMockEl): EnemyMockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: EnemyMockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: EnemyMockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn({ target: this });
      }
      findAll(pred: (el: EnemyMockEl) => boolean): EnemyMockEl[] {
        const out: EnemyMockEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      collectText(): string {
        return [this.textContent, ...this.children.map((c) => c.collectText())]
          .filter(Boolean)
          .join(' ');
      }
    }
    class EnemyMockDoc {
      defaultView = null;
      head: EnemyMockEl;
      private byId = new Map<string, EnemyMockEl>();
      constructor() {
        this.head = new EnemyMockEl(this, 'head');
      }
      getElementById(id: string): EnemyMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): EnemyMockEl {
        const el = new EnemyMockEl(this, tag);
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

    const doc = new EnemyMockDoc();
    const root = new EnemyMockEl(doc, 'div');
    const codexUI = new CodexModalUI();
    codexUI.mount(root as unknown as HTMLElement);
    try {
      codexUI.open('bosses_arenas');
      const body = root.findAll((e) => e.classList.contains('iw-codex-body'))[0]!;
      const enemyGrid = root.findAll((e) => e.classList.contains('iw-codex-enemy-grid'))[0]!;
      expect(enemyGrid.findAll((e) => e.innerHTML.length > 0)).toHaveLength(0);

      const enemyCards = root.findAll((e) => e.classList.contains('iw-codex-enemy-card'));
      expect(enemyCards).toHaveLength(10);
      const newRosterCards = enemyCards.filter((e) => e.classList.contains('is-new-roster'));
      expect(newRosterCards.map((c) => c.dataset.enemyId)).toEqual(['ink_frog', 'folding_fan']);

      // 点击「浮空远射 (3)」职责筛选 -> 原地更新网格仅留 3 种浮空敌（群鸦/纸鸢/折扇傀）
      const rangedBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.enemyRole === 'ranged_air',
      )[0]!;
      rangedBtn.dispatch('click');
      expect(rangedBtn.classList.contains('is-active')).toBe(true);
      expect(rangedBtn.getAttribute('aria-pressed')).toBe('true');
      const rangedCards = root.findAll((e) => e.classList.contains('iw-codex-enemy-card'));
      expect(rangedCards.map((c) => c.dataset.enemyId)).toEqual([
        'crow_flock',
        'paper_kite',
        'folding_fan',
      ]);

      // 校验 4 张精英词缀卡片渲染与 0 innerHTML
      const affixGrid = root.findAll((e) => e.classList.contains('iw-codex-affix-grid'))[0]!;
      expect(affixGrid.findAll((e) => e.innerHTML.length > 0)).toHaveLength(0);
      const affixCards = root.findAll((e) => e.classList.contains('iw-codex-affix-card'));
      expect(affixCards.map((c) => c.dataset.affixId)).toEqual([...ALL_ENEMY_AFFIXES]);
      const stdAffixRule = root.findAll((e) => e.classList.contains('iw-codex-affix-rule'))[0]!;
      expect(stdAffixRule.classList.contains('is-dual-active')).toBe(false);

      // 切换灯阶至「灯阶 7–9 · 高灯变招」并验证保留 body.scrollTop、折扇傀移速换算（82 -> 90）与双词缀精英亮起
      body.scrollTop = 420;
      const highLampBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.bossLampBand === 'high_lamp',
      )[0]!;
      highLampBtn.dispatch('click');
      expect(body.scrollTop).toBe(420);
      const fanCardHigh = root.findAll(
        (e) => e.classList.contains('iw-codex-enemy-card') && e.dataset.enemyId === 'folding_fan',
      )[0]!;
      expect(fanCardHigh.collectText()).toContain('90');
      expect(fanCardHigh.findAll((e) => e.classList.contains('is-scaled')).length).toBeGreaterThan(0);
      const highAffixRule = root.findAll((e) => e.classList.contains('iw-codex-affix-rule'))[0]!;
      expect(highAffixRule.classList.contains('is-dual-active')).toBe(true);
      expect(highAffixRule.textContent).toContain('双词缀');

      // 切回全部 -> 恢复全 10 种，且零英文枚举泄漏
      codexUI.setEnemyRoleFilter('all');
      expect(root.findAll((e) => e.classList.contains('iw-codex-enemy-card'))).toHaveLength(10);
      expect(body.collectText()).not.toMatch(
        /\b(ink_frog|folding_fan|melee_rush|ranged_air|special_support|swift|resilient|splitting|reflecting|undefined|null|NaN)\b/i,
      );

      // Tab #2 元素与六大融合：4 大战地异常状态速查 + 专属并蒂按钮跳转至 Tab #4 并高亮目标灯芯
      codexUI.open('elements');
      const elCodex = buildElementAndFusionCodex();
      expect(elCodex.elementalStatuses.map((s) => s.id)).toEqual([...ALL_ELEMENTAL_STATUS_IDS]);
      expect(elCodex.fusions.every((f) => Boolean(f.exclusiveDualWickId && f.exclusiveDualWickName))).toBe(true);

      const statusGrid = root.findAll((e) => e.classList.contains('iw-codex-status-grid'))[0]!;
      expect(statusGrid.findAll((e) => e.innerHTML.length > 0)).toHaveLength(0);
      const statusCards = root.findAll((e) => e.classList.contains('iw-codex-status-card'));
      expect(statusCards.map((c) => c.dataset.statusId)).toEqual([...ALL_ELEMENTAL_STATUS_IDS]);
      const statusRuleText = root.findAll((e) => e.classList.contains('iw-codex-status-rule'))[0]!
        .textContent;
      expect(statusRuleText).toContain('+1.5× 暴伤，封顶 3.25×');
      const statusText = statusGrid.collectText();
      expect(statusText).toContain('0.25s');
      expect(statusText).toContain('0.35s');
      expect(statusText).toContain('130px');
      expect(statusText).toContain('灯笼鬼');
      expect(statusText).toContain('灯火');
      expect(statusText).toContain('清街灯');
      expect(statusText).toContain('香炉');
      expect(statusText).not.toContain('燃灯鬼');
      expect(statusText).not.toContain('炎灯');
      expect(statusText).not.toContain('净域灯');
      expect(statusText).not.toContain('反伤');
      expect(statusText).not.toMatch(
        /\b(burn|slow|frozen|contagious_burn|DPS|undefined|null|NaN)\b/i,
      );

      // 点击「蒸汽爆」卡上的「专属并蒂：并蒂·冰火盏 →」跳转 Tab #4 双门并蒂并高亮目标卡
      const steamJumpBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.jumpWickId === 'wick_dual_ember_frost',
      )[0]!;
      expect(steamJumpBtn.textContent).toContain('专属并蒂：');
      steamJumpBtn.dispatch('click');

      const highlightedCards = root.findAll(
        (e) =>
          e.classList.contains('iw-codex-wick-card') && e.classList.contains('is-highlighted'),
      );
      expect(highlightedCards).toHaveLength(1);
      expect(highlightedCards[0]!.dataset.wickId).toBe('wick_dual_ember_frost');
      expect(highlightedCards[0]!.collectText()).toContain('✦ 刚跳转');

      // 切换灯芯筛选池后自动清除高亮避免残留，但保留「← 返回来源页签」面包屑并可一键跳回
      const allPoolBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.wickPool === 'all',
      )[0]!;
      allPoolBtn.dispatch('click');
      expect(
        root.findAll(
          (e) =>
            e.classList.contains('iw-codex-wick-card') && e.classList.contains('is-highlighted'),
        ),
      ).toHaveLength(0);
      const backBtn1 = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.action === 'codex-jump-back',
      )[0]!;
      expect(backBtn1.textContent).toBe('← 返回「元素与六大融合」');
      backBtn1.dispatch('click');
      expect(root.findAll((e) => e.classList.contains('iw-codex-status-grid'))).toHaveLength(1);
      expect(root.findAll((e) => e.dataset.action === 'codex-jump-back')).toHaveLength(0);

      // Tab #3 五大门派：全部 5 门派计数与 filterWickCodexEntries 1:1 吻合，点击霜门直达 Tab #4 + 返回面包屑
      for (const sect of ['ember', 'frost', 'thunder', 'shadow', 'misc'] as const) {
        expect(getSectWickCount(sect)).toBe(
          filterWickCodexEntries({ pool: 'all', sect }).entries.length,
        );
      }
      codexUI.open('sects_seals');
      const frostCount = getSectWickCount('frost');
      const frostSectBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.jumpSect === 'frost',
      )[0]!;
      expect(frostSectBtn.textContent).toBe(`查看霜门灯芯 (${frostCount}) →`);
      frostSectBtn.dispatch('click');
      expect(root.findAll((e) => e.classList.contains('iw-codex-wick-card'))).toHaveLength(
        frostCount,
      );
      const backBtnSect = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.action === 'codex-jump-back',
      )[0]!;
      expect(backBtnSect.textContent).toBe('← 返回「门派 2/3/5 与蜡封」');

      // Tab #7 成就与卷宗：点击「解锁兵刃 · 算盘珠 →」直达 Tab #5 兵刃页并暖金高亮，setMarketFilter 清高亮，点返回回到 Tab #7
      codexUI.open('achievements');
      const weaponJumpBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.jumpWeaponId === 'abacus_bead',
      )[0]!;
      expect(weaponJumpBtn.textContent).toBe('解锁兵刃 · 算盘珠 →');
      weaponJumpBtn.dispatch('click');
      const highlightedWeapons = root.findAll(
        (e) =>
          e.classList.contains('iw-codex-weapon-card') && e.classList.contains('is-highlighted'),
      );
      expect(highlightedWeapons).toHaveLength(1);
      expect(highlightedWeapons[0]!.dataset.weaponId).toBe('abacus_bead');
      expect(highlightedWeapons[0]!.collectText()).toContain('✦ 刚跳转');
      codexUI.setMarketFilter({ section: 'weapons' });
      expect(
        root.findAll(
          (e) =>
            e.classList.contains('iw-codex-weapon-card') && e.classList.contains('is-highlighted'),
        ),
      ).toHaveLength(0);
      const backBtnAch = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.action === 'codex-jump-back',
      )[0]!;
      expect(backBtnAch.textContent).toBe('← 返回「成就与卷宗 (15)」');
      backBtnAch.dispatch('click');
      expect(root.findAll((e) => e.classList.contains('iw-codex-ach-card')).length).toBeGreaterThan(
        0,
      );

      // Tab #7 点击单灯芯成就奖励（「红莲灯芯」）直达 Tab #4 并暖金高亮，可返回 Tab #7
      const singleWickJump = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.jumpWickId === 'wick_crimson_lotus',
      )[0]!;
      expect(singleWickJump.textContent).toBe('解锁灯芯 · 红莲灯芯 →');
      singleWickJump.dispatch('click');
      const highlightedSingleWick = root.findAll(
        (e) =>
          e.classList.contains('iw-codex-wick-card') && e.classList.contains('is-highlighted'),
      );
      expect(highlightedSingleWick).toHaveLength(1);
      expect(highlightedSingleWick[0]!.dataset.wickId).toBe('wick_crimson_lotus');
      expect(highlightedSingleWick[0]!.collectText()).toContain('✦ 刚跳转');
      root
        .findAll((e) => e.tagName === 'BUTTON' && e.dataset.action === 'codex-jump-back')[0]!
        .dispatch('click');

      // Tab #7 点击多并蒂成就奖励「解锁 3 枚并蒂灯芯 →」直达 Tab #4 双门并蒂池（展示全部 6 枚并蒂灯芯）
      const dualUnlockJump = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.dataset.jumpWickPool === 'dual',
      )[0]!;
      expect(dualUnlockJump.textContent).toBe('解锁 3 枚并蒂灯芯 →');
      dualUnlockJump.dispatch('click');
      expect(root.findAll((e) => e.classList.contains('iw-codex-wick-card'))).toHaveLength(6);
    } finally {
      codexUI.destroy();
    }
  });

  it('single-source aligns Tab #6 mid/late tactical enemy telegraphs, angles, and elite nights to CombatSim constants and forward-compatibly renders future arena maps', () => {
    const codex = buildBossAndArenaCodex('standard');
    const byId = Object.fromEntries(codex.enemies.map((e) => [e.id, e]));

    // 1. 纸鸢：单源蓄力前摇 + 精英三向扇弹起始夜数
    const kite = byId.paper_kite!;
    expect(kite.behaviorSummary).toContain(`${PAPER_KITE_TELEGRAPH_SEC}s`);
    expect(kite.behaviorSummary).toContain(`第 ${PAPER_KITE_ELITE_MIN_NIGHT} 夜`);
    expect(kite.behaviorSummary).toContain('三向扇弹');

    // 2. 灯笼鬼：单源引信时长（保留现有反爆与中夜反制数值）
    const ghost = byId.lantern_ghost!;
    expect(ghost.behaviorSummary).toContain(`${LANTERN_GHOST_FUSE_SEC}s`);
    expect(ghost.behaviorSummary).toContain(`第 ${MIDGAME_COUNTERPLAY_MIN_NIGHT} 夜`);
    expect(ghost.behaviorSummary).toContain(
      `${Math.round(LANTERN_GHOST_COUNTER_BLAST_HP_FRAC * 100)}%`,
    );
    expect(ghost.behaviorSummary).toContain(`${LANTERN_GHOST_COUNTER_BLAST_BURN_SEC}s`);

    // 3. 影伞：单源公式推导正面格挡角度（130°）+ 破军灯破甲伞盾裂开直伤
    const umbrella = byId.shadow_umbrella!;
    const expectedShieldDeg = Math.round((SHADOW_UMBRELLA_SHIELD_HALF_RAD * 2 * 180) / Math.PI);
    expect(expectedShieldDeg).toBe(130);
    expect(umbrella.behaviorSummary).toContain(`${expectedShieldDeg}°`);
    expect(umbrella.behaviorSummary).toContain('70%');
    expect(umbrella.behaviorSummary).toContain('破军灯');
    expect(umbrella.behaviorSummary).toContain('伞盾裂开');
    expect(umbrella.behaviorSummary).toContain('正面可直伤');

    // 4. 砚台怪：单源震地蓄力前摇 + 四向裂纹预警
    const golem = byId.inkstone_golem!;
    expect(golem.behaviorSummary).toContain(`${INKSTONE_SLAM_TELEGRAPH_SEC}s`);
    expect(golem.behaviorSummary).toContain('四向裂纹');
    expect(golem.counterplayTip).toContain('四向裂纹');

    // 5. 更夫：单源敲锣前摇 + 半径 240 加速锣预警区
    const watchman = byId.night_watchman!;
    expect(watchman.behaviorSummary).toContain(`${WATCHMAN_GONG_TELEGRAPH_SEC}s`);
    expect(watchman.behaviorSummary).toContain('240');
    expect(watchman.behaviorSummary).toContain('加速锣预警区');

    // 6. 5 种战术敌怪文案 0 英文枚举/代码词泄漏（含 px / undefined / null / NaN）
    const tacticalTexts = [kite, ghost, umbrella, golem, watchman]
      .flatMap((e) => [e.name, e.roleTag, e.behaviorSummary, e.counterplayTip])
      .join(' ');
    expect(tacticalTexts).not.toMatch(
      /\b(paper_kite|lantern_ghost|shadow_umbrella|inkstone_golem|night_watchman|undefined|null|NaN|px)\b/i,
    );

    // 7. 图鉴斗场列表前向兼容未来第 4 张地图（同时 100% 保留宣纸古庭 / 曲水墨庭 / 墨竹寒庭原貌）
    const futureMapId = 'bamboo_court' as unknown as ArenaMapId;
    const mutableMaps = ARENA_MAPS as Record<string, ArenaMapMeta>;
    const mutableIds = ALL_ARENA_MAP_IDS as unknown as ArenaMapId[];
    try {
      mutableMaps[futureMapId] = {
        id: futureMapId,
        nameZh: '墨竹寒庭',
        subtitleZh: '竹影寒庭 · 翠竹掩体遮镖 · 霜径缓行',
        tagsZh: ['1720×1120', '寒竹掩体', '霜径缓行'],
        config: {
          id: futureMapId,
          width: 1720,
          height: 1120,
          wallInset: 48,
          obstacles: [
            {
              id: 'bamboo_nw',
              kind: 'stone_pillar',
              x: 560,
              y: 380,
              radius: 34,
              blocksEnemyProjectiles: true,
            },
          ],
          terrainZones: [
            {
              id: 'frost_path',
              kind: 'shallow_ink',
              x: 400,
              y: 800,
              width: 920,
              height: 84,
              speedMult: 0.8,
            },
          ],
        },
      };
      mutableIds.push(futureMapId);

      const codexWithThird = buildBossAndArenaCodex('standard');
      expect(codexWithThird.arenas).toHaveLength(ALL_ARENA_MAP_IDS.length);
      const bamboo = codexWithThird.arenas.find((a) => a.id === futureMapId)!;
      expect(bamboo.name).toBe('墨竹寒庭');
      expect(bamboo.isDefault).toBe(false);
      expect(bamboo.accentColor).toBe('#52C4A8');
      expect(bamboo.ruleSummary).toContain('竹影寒庭');
      expect(bamboo.ruleSummary).toContain('1 处场内掩体');
      expect(bamboo.ruleSummary).toContain('80%');
      expect(bamboo.ruleSummary).not.toContain('曲水');
      expect(bamboo.tacticalTip).not.toContain('曲水');
      expect(`${bamboo.ruleSummary} ${bamboo.tacticalTip}`).not.toMatch(
        /\b(bamboo_court|stone_pillar|shallow_ink|undefined|null|NaN)\b/i,
      );
    } finally {
      const idx = mutableIds.indexOf(futureMapId);
      if (idx >= 0) mutableIds.splice(idx, 1);
      delete mutableMaps[futureMapId];
    }
  });

  it('Round 2 [P2-3] & [Q-09 P2] regression: generalizes ink_frog & flying enemy terrain/cover copy, exposes high_card 1-card thunder -1 chain, and widens slow tag upper bound to 0.70×', () => {
    const bossArenaCodex = buildBossAndArenaCodex('standard');
    const enemyById = Object.fromEntries(bossArenaCodex.enemies.map((e) => [e.id, e]));

    // 1. 墨蛙（ink_frog）：跃扑无视地形（含曲水浅滩与墨竹霜径），文案覆盖双图地形与掩体
    const frog = enemyById.ink_frog!;
    expect(frog.terrainTag).toBe('跃扑无视地形');
    expect(frog.behaviorSummary).toContain('浅滩');
    expect(frog.behaviorSummary).toContain('霜径');
    expect(frog.behaviorSummary).toContain('灯柱');
    expect(frog.behaviorSummary).toContain('寒竹');
    expect(frog.behaviorSummary).not.toContain('曲水墨庭');
    expect(frog.counterplayTip).toContain('掩体');
    expect(frog.counterplayTip).toContain('寒竹');

    // 2. 浮空敌（群鸦 / 纸鸢 / 折扇傀）：地形与掩体文案不再局限于曲水浅滩/曲水灯柱/曲水石柱
    for (const flyingId of ['crow_flock', 'paper_kite', 'folding_fan'] as const) {
      const entry = enemyById[flyingId]!;
      expect(entry.behaviorSummary).toContain('浅滩');
      expect(entry.behaviorSummary).toContain('霜径');
      expect(entry.behaviorSummary).not.toContain('曲水浅滩');
      expect(entry.counterplayTip).toContain('掩体');
      expect(entry.counterplayTip).toContain('寒竹');
      expect(entry.counterplayTip).not.toContain('曲水灯柱');
      expect(entry.counterplayTip).not.toContain('曲水石柱');
    }

    // 3. 散牌 spellFeelBadgeText 单源透出 1 张雷-1跳
    const hands = buildHandCodexEntries();
    const highCard = hands.find((h) => h.handType === 'high_card')!;
    expect(highCard.spellFeelBadgeText).toContain('雷-1跳');
    expect(highCard.spellFeelBadgeText).toBe('范围 1张0.55×→3张1.0× · 1张雷-1跳 · 1张影吸-6%');

    // 4. 寒霜减速标签覆盖实机上界 0.70×（含阵缚 0.70×）
    const { elementalStatuses } = buildElementAndFusionCodex();
    const slow = elementalStatuses.find((s) => s.id === 'slow')!;
    expect(slow.tag).toContain('0.45×');
    expect(slow.tag).toContain('0.70×');
  });

  it('[RT6-P2-1] 杂家融合专精文案与 scoring.ts 排除 1+1 对子融合单源对齐', () => {
    const miscSig = formatSectSignatureHands(SECTS.misc);
    expect(miscSig).toContain('2+2常规融合');
    expect(miscSig).not.toContain('元素融合');
    expect(SECTS.misc.description).toContain('常规 2+2 融合（≥4 张计分）');
    expect(SECTS.misc.tiers).toHaveLength(3);
    for (const tier of SECTS.misc.tiers) {
      expect(tier.description).toContain('常规 2+2 融合');
    }
  });
});
