import { HAND_BASE_STATS, WALKERS_BY_ID, WICKS } from '../data';
import type { ManualLevelMap, WalkerId, WeaponTier } from '../sim/contracts';
import { ACHIEVEMENTS, type LifetimeStats } from '../sim/meta';
import {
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
  type AchievementCodexCategoryFilter,
  type BossCodexLampBand,
  type CodexTabId,
  type EnemyCodexEntry,
  type EnemyCodexRoleFilter,
  type MarketCodexSection,
  type MarketItemRarityFilter,
  type WickCodexPoolFilter,
  type WickCodexSectFilter,
} from './codexViewModel';
import {
  UI_THEME,
  createEl,
  createIconSpan,
  getSectColor,
  injectInkwickStyles,
  renderArenaMapSvg,
  renderDualLotusSvg,
  renderElementSvg,
  renderSealSvg,
  renderSectSvg,
  renderWickGlyphSvg,
} from './styles';

export const CODEX_STYLE_ELEMENT_ID = 'inkwick-codex-styles';

export interface CodexModalState {
  readonly manualLevels?: Readonly<Partial<ManualLevelMap>>;
  readonly unlockedWickIds?: ReadonlySet<string>;
  readonly unlockedAchievementIds?: ReadonlySet<string>;
  readonly lifetimeStats?: LifetimeStats;
  readonly highestClearedLampByWalker?: Readonly<Partial<Record<WalkerId, number>>>;
}

export interface CodexModalCallbacks {
  readonly onClose?: () => void;
}

export const INKWICK_CODEX_CSS = `
.iw-codex-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(12, 10, 8, 0.78);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 18px;
  pointer-events: auto;
  z-index: 70;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  color: ${UI_THEME.inkText};
}
.iw-codex-backdrop.is-open {
  display: flex;
}
.iw-codex-backdrop *, .iw-codex-backdrop *::before, .iw-codex-backdrop *::after {
  box-sizing: border-box;
}

.iw-codex-shell {
  width: min(1180px, 96%);
  height: min(740px, 92%);
  display: flex;
  flex-direction: column;
  padding: 15px 18px;
  gap: 11px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-codex-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 9px;
}
.iw-codex-title {
  font-size: 17px;
  font-weight: 900;
  letter-spacing: 0.05em;
  color: ${UI_THEME.xuanPaper};
  white-space: nowrap;
}
.iw-codex-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-codex-tabs .iw-btn-ghost {
  padding: 4px 8px;
  font-size: 11.5px;
  white-space: nowrap;
}
.iw-codex-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-right: 4px;
  scrollbar-width: thin;
  scrollbar-color: rgba(242, 179, 91, 0.45) rgba(21, 18, 14, 0.45);
}
.iw-codex-body::-webkit-scrollbar {
  width: 6px;
}
.iw-codex-body::-webkit-scrollbar-track {
  background: rgba(21, 18, 14, 0.45);
  border-radius: 999px;
}
.iw-codex-body::-webkit-scrollbar-thumb {
  background: rgba(242, 179, 91, 0.45);
  border-radius: 999px;
  border: 1px solid rgba(21, 18, 14, 0.65);
}
.iw-codex-body::-webkit-scrollbar-thumb:hover {
  background: rgba(242, 179, 91, 0.72);
}

/* Tab 1: Hands & Manuals */
.iw-codex-hand-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-hand-card {
  padding: 10px 12px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-hand-card.is-upgraded {
  border-color: rgba(242, 179, 91, 0.55);
  background: rgba(242, 179, 91, 0.08);
}
.iw-codex-hand-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-hand-top .iw-chip-badge,
.iw-codex-hand-top .iw-mult-badge {
  white-space: nowrap;
  flex-shrink: 0;
}
.iw-codex-mini-cards {
  display: flex;
  gap: 5px;
  align-items: center;
}
.iw-mini-card {
  width: 34px;
  height: 44px;
  border-radius: 5px;
  background: linear-gradient(165deg, ${UI_THEME.xuanPaperLight}, ${UI_THEME.xuanPaper});
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  font-size: 12px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}
.iw-mini-card.is-nonscoring {
  opacity: 0.45;
  border-style: dashed;
}

/* Tab 2: Elements & Fusions */
.iw-codex-rule-banner {
  padding: 9px 12px;
  border-radius: 7px;
  background: rgba(242, 179, 91, 0.11);
  border: 1px solid rgba(242, 179, 91, 0.42);
  font-size: 12px;
  color: #F6E6C6;
  line-height: 1.45;
}
.iw-codex-el-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-el-card {
  position: relative;
  overflow: hidden;
  padding: 12px 11px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
}
.iw-codex-el-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--el-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-fusion-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-fusion-card {
  position: relative;
  overflow: hidden;
  padding: 12px 12px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-fusion-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3.5px;
  background: linear-gradient(90deg, var(--f-c1) 0%, var(--f-c1) 50%, var(--f-c2) 50%, var(--f-c2) 100%);
  pointer-events: none;
}
.iw-codex-jump-pill {
  cursor: pointer;
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid rgba(242, 179, 91, 0.62);
  background: rgba(242, 179, 91, 0.12);
  color: #FCE0A2;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.iw-codex-jump-pill:hover {
  background: rgba(242, 179, 91, 0.24);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-codex-back-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 6px;
  background: #231D15;
  border: 1px solid rgba(242, 179, 91, 0.52);
  box-shadow: 0 4px 12px rgba(10, 8, 6, 0.55);
  font-size: 11.5px;
  color: #FCE0A2;
}
.iw-codex-back-btn {
  cursor: pointer;
  padding: 2px 9px;
  border-radius: 4px;
  border: 1px solid rgba(242, 179, 91, 0.65);
  background: rgba(21, 18, 14, 0.72);
  color: #FFE4A8;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.iw-codex-back-btn:hover {
  background: rgba(242, 179, 91, 0.24);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-codex-weapon-card.is-highlighted {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.14);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55);
}
.iw-codex-ach-reward-jump {
  font-size: 10.5px;
  padding: 1.5px 7px;
}
.iw-codex-status-rule {
  padding: 7px 11px;
  border-radius: 6px;
  background: rgba(46, 138, 132, 0.12);
  border: 1px solid rgba(114, 198, 190, 0.32);
  font-size: 11.5px;
  line-height: 1.45;
  color: #CDECE6;
}
.iw-codex-status-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.iw-codex-status-card {
  position: relative;
  overflow: hidden;
  padding: 9px 11px 9px 13px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.16);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  line-height: 1.42;
}
.iw-codex-status-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--st-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-status-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-codex-status-name {
  font-size: 12.5px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-status-tag {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 10.5px;
  font-weight: 700;
  color: #FCE0A2;
  background: rgba(242, 179, 91, 0.12);
  border: 1px solid rgba(242, 179, 91, 0.34);
  font-variant-numeric: tabular-nums;
}
.iw-codex-status-sources {
  font-size: 10.5px;
  color: #B8AC97;
}
.iw-codex-status-mech {
  color: #E2D9C6;
}
.iw-codex-status-synergy {
  font-size: 11px;
  color: #9EE2D6;
}

/* Tab 3: Sects & Seals */
.iw-codex-sect-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-sect-card {
  position: relative;
  overflow: hidden;
  padding: 10px 12px 10px 15px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
}
.iw-codex-sect-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--sect-c);
  pointer-events: none;
}
.iw-codex-seal-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-seal-card {
  padding: 10px 11px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

/* Tab 4: Wicks Catalog */
.iw-codex-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-wick-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-wick-card {
  position: relative;
  overflow: hidden;
  scroll-margin-top: 46px;
  padding: 10px 11px 10px 14px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-wick-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--w-c);
  pointer-events: none;
}
.iw-codex-wick-card.is-locked {
  opacity: 0.56;
  border-style: dashed;
}
.iw-codex-wick-card.is-highlighted {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.14);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55);
}
.iw-codex-highlight-pill {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 800;
  color: #1A1714;
  background: ${UI_THEME.lanternWarm};
}
.iw-codex-search {
  background: #1B1713;
  color: ${UI_THEME.xuanPaper};
  border: 1px solid rgba(233, 225, 207, 0.28);
  border-radius: 5px;
  padding: 4px 8px;
  font-family: inherit;
  font-size: 12px;
  min-width: 170px;
}

/* Tab 5: Night Market Codex */
.iw-codex-market-filters {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.iw-codex-market-results {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.iw-codex-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-codex-market-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-market-card {
  position: relative;
  overflow: hidden;
  padding: 10px 11px 10px 14px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-market-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--m-c, #7A8E96);
  pointer-events: none;
}
.iw-codex-market-card.is-legendary {
  border-color: rgba(242, 179, 91, 0.68);
  background: rgba(242, 179, 91, 0.09);
  box-shadow: inset 0 0 0 1px rgba(242, 179, 91, 0.22);
}
.iw-codex-market-name {
  font-size: 13px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-price-pill {
  border-color: rgba(242, 179, 91, 0.45);
  color: #FFE8B8;
  white-space: nowrap;
}
.iw-codex-synergy-pill {
  border-color: rgba(242, 179, 91, 0.5);
  background: rgba(242, 179, 91, 0.14);
  color: #FFEBB8;
}
.iw-codex-restrict-pill {
  border-color: rgba(62, 124, 140, 0.55);
  background: rgba(62, 124, 140, 0.18);
  color: #C9EDF3;
}
.iw-codex-market-effect {
  font-size: 11.5px;
  font-weight: 700;
  color: #F2D8A7;
  line-height: 1.38;
}
.iw-codex-weapon-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-weapon-card {
  position: relative;
  overflow: hidden;
  scroll-margin-top: 46px;
  padding: 10px 12px 10px 15px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-weapon-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: linear-gradient(180deg, #BFA272 0%, ${UI_THEME.elements.frost} 34%, #9A6BB8 67%, ${UI_THEME.lanternWarm} 100%);
  pointer-events: none;
}
.iw-codex-weapon-tiers {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}
.iw-codex-tier-cell {
  padding: 5px 6px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.62);
  border: 1px solid rgba(233, 225, 207, 0.16);
  border-top: 2px solid var(--t-c, #BFA272);
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-tier-cell.is-tier-4 {
  background: rgba(242, 179, 91, 0.1);
  border-color: rgba(242, 179, 91, 0.45);
  border-top-color: ${UI_THEME.lanternWarm};
}
.iw-codex-tier-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  font-weight: 800;
  color: var(--t-c, #E9E1CF);
}
.iw-codex-tier-dmg {
  font-size: 11px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-tier-cd {
  font-size: 10px;
  color: ${UI_THEME.inkMuted};
}
.iw-codex-tier-perk {
  font-size: 10px;
  line-height: 1.3;
  color: #DFD5C2;
}
.iw-codex-market-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 12px;
  color: ${UI_THEME.inkMuted};
  border: 1px dashed rgba(233, 225, 207, 0.22);
  border-radius: 7px;
}

/* Tab 6: Achievements & Lifetime Dossier */
.iw-codex-ach-overview {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.045);
  border: 1px solid rgba(233, 225, 207, 0.16);
}
.iw-codex-ach-overview-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
}
.iw-codex-ach-bar {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(21, 18, 14, 0.85);
  border: 1px solid rgba(233, 225, 207, 0.18);
  overflow: hidden;
}
.iw-codex-ach-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #C78E3A, ${UI_THEME.lanternWarm});
}
.iw-codex-dossier-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 7px;
}
.iw-codex-dossier-card {
  padding: 7px 9px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.65);
  border: 1px solid rgba(233, 225, 207, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-dossier-label {
  font-size: 10px;
  color: ${UI_THEME.inkMuted};
}
.iw-codex-dossier-value {
  font-size: 15px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
  line-height: 1.2;
}
.iw-codex-dossier-note {
  font-size: 10px;
  color: #B9E5EC;
}
.iw-codex-walker-lamp-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.iw-codex-walker-lamp-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2.5px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(21, 18, 14, 0.68);
  border: 1px solid rgba(233, 225, 207, 0.18);
  border-left: 3px solid var(--wl-c, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
}
.iw-codex-walker-lamp-pill.is-cleared {
  border-color: rgba(242, 179, 91, 0.45);
  border-left: 3px solid var(--wl-c, ${UI_THEME.lanternWarm});
}
.iw-codex-walker-lamp-tier {
  font-size: 10px;
  color: #B8AC97;
}
.iw-codex-walker-lamp-pill.is-cleared .iw-codex-walker-lamp-tier {
  color: #FFEBB8;
}
.iw-codex-ach-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-ach-card {
  position: relative;
  overflow: hidden;
  padding: 10px 12px 10px 15px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.045);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-ach-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--a-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-ach-card.is-unlocked {
  background: rgba(242, 179, 91, 0.1);
  border-color: rgba(242, 179, 91, 0.56);
}
.iw-codex-ach-card.is-locked {
  border-style: dashed;
  background: rgba(21, 18, 14, 0.55);
}
.iw-codex-ach-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-ach-name-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}
.iw-codex-ach-status {
  font-size: 10px;
  font-weight: 800;
  padding: 1.5px 7px;
  border-radius: 999px;
  white-space: nowrap;
}
.iw-codex-ach-status.is-unlocked {
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid rgba(242, 179, 91, 0.64);
  color: #FFF3CF;
}
.iw-codex-ach-status.is-locked {
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.2);
  color: #B8AC97;
}
.iw-codex-ach-desc {
  font-size: 11.5px;
  line-height: 1.38;
  color: #E7DEC9;
}
.iw-codex-ach-meter-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-codex-ach-meter-label {
  font-size: 10.5px;
  color: #B9E5EC;
}
.iw-codex-ach-reward-pill {
  border-color: rgba(242, 179, 91, 0.48);
  background: rgba(242, 179, 91, 0.14);
  color: #FFF0CC;
  font-weight: 700;
}

/* Tab 6: Bosses & Arenas */
.iw-codex-boss-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
}
.iw-codex-boss-band-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.iw-codex-boss-band-summary {
  font-size: 11px;
  font-weight: 700;
  color: #F4DCA8;
  font-variant-numeric: tabular-nums;
}
.iw-codex-boss-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-boss-card {
  position: relative;
  overflow: hidden;
  padding: 9px 11px 9px 13px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.2);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-boss-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--b-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-boss-card.is-high-lamp {
  border-color: rgba(154, 107, 184, 0.52);
  background: rgba(107, 74, 138, 0.12);
}
.iw-codex-boss-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-codex-boss-name {
  font-size: 15px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-boss-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}
.iw-codex-boss-stat {
  padding: 4px 6px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.72);
  border: 1px solid rgba(233, 225, 207, 0.13);
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.iw-codex-boss-stat-label {
  font-size: 9.5px;
  color: ${UI_THEME.inkMuted};
}
.iw-codex-boss-stat-val {
  font-size: 12px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-boss-stat-val.is-scaled {
  color: #F6CB7A;
}
.iw-codex-boss-patterns {
  display: flex;
  flex-direction: column;
  gap: 2.5px;
  font-size: 11px;
  line-height: 1.36;
  color: #DFD5C2;
}
.iw-codex-boss-variant {
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.68);
  border: 1px dashed rgba(233, 225, 207, 0.22);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-codex-boss-variant.is-active {
  background: rgba(107, 74, 138, 0.22);
  border-style: solid;
  border-color: rgba(193, 152, 224, 0.62);
}
.iw-codex-boss-variant-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  font-weight: 800;
  color: #E7D6F8;
}
.iw-codex-boss-variant-tag {
  font-size: 9.5px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(233, 225, 207, 0.1);
  color: #CFC6B4;
  white-space: nowrap;
}
.iw-codex-boss-variant.is-active .iw-codex-boss-variant-tag {
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid rgba(242, 179, 91, 0.62);
  color: #FFF2C8;
}
.iw-codex-boss-variant-desc {
  font-size: 10.5px;
  line-height: 1.36;
  color: #D8CEBC;
}
.iw-codex-boss-prep {
  margin-top: auto;
  padding-top: 4px;
  border-top: 1px solid rgba(233, 225, 207, 0.12);
  font-size: 10.5px;
  line-height: 1.34;
  color: #BCEEE1;
}
.iw-codex-arena-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.iw-codex-arena-card {
  position: relative;
  overflow: hidden;
  padding: 8px 10px 8px 12px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.2);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.iw-codex-arena-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--m-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-arena-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 5px 6px;
}
.iw-codex-arena-name-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
}
.iw-codex-arena-rule {
  font-size: 11px;
  line-height: 1.4;
  color: #E5DCC8;
}
.iw-codex-arena-tip {
  font-size: 10.5px;
  line-height: 1.35;
  color: #B9E5EC;
}
.iw-codex-mech-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.iw-codex-mech-card {
  position: relative;
  overflow: hidden;
  padding: 7px 10px 7px 12px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.72);
  border: 1px solid rgba(233, 225, 207, 0.16);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-codex-mech-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: var(--mc-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-mech-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-mech-desc {
  font-size: 10.5px;
  line-height: 1.36;
  color: #D2C8B5;
}
.iw-codex-enemy-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-enemy-scaling {
  font-size: 11px;
  color: #DFD5C2;
  font-variant-numeric: tabular-nums;
}
.iw-codex-enemy-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.iw-codex-enemy-filters .iw-btn-ghost {
  padding: 3px 9px;
  font-size: 11px;
}
.iw-codex-enemy-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.iw-codex-enemy-card {
  position: relative;
  overflow: hidden;
  padding: 8px 10px 8px 13px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.045);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-enemy-card.is-new-roster {
  background: rgba(82, 196, 168, 0.07);
  border-color: rgba(82, 196, 168, 0.42);
}
.iw-codex-enemy-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--en-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-enemy-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-codex-enemy-name-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.iw-codex-enemy-name {
  font-size: 13.5px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
  white-space: nowrap;
}
.iw-codex-enemy-new-badge {
  font-size: 9.5px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(82, 196, 168, 0.22);
  border: 1px solid rgba(82, 196, 168, 0.62);
  color: #C7F7EB;
  white-space: nowrap;
}
.iw-codex-enemy-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 10px;
  padding: 3px 7px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.68);
  border: 1px solid rgba(233, 225, 207, 0.11);
  font-size: 10.5px;
  color: #D9CEB8;
}
.iw-codex-enemy-stat-val {
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-enemy-stat-val.is-scaled {
  color: ${UI_THEME.lanternWarm};
}
.iw-codex-enemy-behavior {
  font-size: 11px;
  line-height: 1.38;
  color: #E5DCC8;
}
.iw-codex-enemy-counter {
  font-size: 10.5px;
  line-height: 1.34;
  color: #B9E5EC;
}
.iw-codex-affix-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-affix-rule {
  font-size: 11px;
  color: #DFD5C2;
  font-variant-numeric: tabular-nums;
}
.iw-codex-affix-rule.is-dual-active {
  color: ${UI_THEME.lanternWarm};
  font-weight: 700;
}
.iw-codex-affix-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.iw-codex-affix-card {
  position: relative;
  overflow: hidden;
  padding: 8px 10px 8px 13px;
  border-radius: 7px;
  background: rgba(21, 18, 14, 0.72);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-affix-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--af-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-affix-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-codex-affix-glyph {
  font-size: 10px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(242, 179, 91, 0.14);
  border: 1px solid rgba(242, 179, 91, 0.48);
  color: #F8DCA3;
  white-space: nowrap;
}
`;

const WEAPON_TIER_ACCENTS: Readonly<Record<WeaponTier, string>> = {
  1: '#BFA272',
  2: UI_THEME.elements.frost,
  3: '#9A6BB8',
  4: UI_THEME.lanternWarm,
};

function injectCodexStyles(doc: Document): void {
  injectInkwickStyles(doc);
  if (doc.getElementById(CODEX_STYLE_ELEMENT_ID)) return;
  const style = doc.createElement('style');
  style.id = CODEX_STYLE_ELEMENT_ID;
  style.textContent = INKWICK_CODEX_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * 「墨烛图鉴与牌型速查」七标签页水墨浮窗（纯 DOM API 安全构建，零动态 `.innerHTML`）：
 * - 1. 牌型与诀谱（10 牌型 + 实时等级 + 迷你符牌构成示意）
 * - 2. 元素与六大融合（4 元素无障碍符号 + 6 融合 + 专属并蒂反链）
 * - 3. 门派 2/3/5 与四大蜡封（含并蒂双门派简明说明）
 * - 4. 灯芯图鉴（支持全部 / 初阶常驻 / 专属并蒂 / 行者专属、门派与关键字筛选）
 * - 5. 夜市图鉴（32 属性器物 + 8 兵刃 T1→T4 + 6 符牌包 + 5 秘籍卷轴 = 51 条，支持分区/品阶/关键字筛选）
 * - 6. 首领敌谱与斗场（三大首领常规/灯阶 7–10 真招与实时血量换算 + 全斗场地形 + 局内三大符灯 + 全 10 种夜域墨灵敌谱 + 四大精英词缀速查）
 * - 7. 成就与卷宗（15 项成就 + 生涯卷宗 + 行者灯阶进度）
 */
export class CodexModalUI {
  private backdropEl: HTMLDivElement | null = null;
  private tabsEl: HTMLDivElement | null = null;
  private bodyEl: HTMLDivElement | null = null;

  private activeTab: CodexTabId = 'hands';
  private wickPool: WickCodexPoolFilter = 'all';
  private wickSect: WickCodexSectFilter = 'all';
  private wickQuery = '';
  private highlightedWickId: string | null = null;
  private highlightedWeaponId: string | null = null;
  private backNav: { readonly fromTab: CodexTabId; readonly fromLabel: string } | null = null;
  private marketSection: MarketCodexSection = 'all';
  private marketRarity: MarketItemRarityFilter = 'all';
  private marketQuery = '';
  private bossLampBand: BossCodexLampBand = 'standard';
  private enemyRoleFilter: EnemyCodexRoleFilter = 'all';
  private achievementCategory: AchievementCodexCategoryFilter = 'all';
  private achievementQuery = '';
  private isOpenState = false;
  private state: CodexModalState = {};
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private readonly callbacks: CodexModalCallbacks;

  constructor(callbacks: CodexModalCallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectCodexStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const backdrop = createEl(doc, 'div', `iw-codex-backdrop${this.isOpenState ? ' is-open' : ''}`);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.close();
      }
    });

    const shell = createEl(doc, 'div', 'iw-panel iw-codex-shell');

    const header = createEl(doc, 'div', 'iw-codex-header');
    const title = createEl(doc, 'div', 'iw-codex-title', '墨烛图鉴与牌型速查');
    const tabs = createEl(doc, 'div', 'iw-codex-tabs');
    const closeBtn = createEl(doc, 'button', 'iw-btn-ghost', '关闭 [Esc]');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());

    header.append(title, tabs, closeBtn);

    const body = createEl(doc, 'div', 'iw-codex-body');
    shell.append(header, body);
    backdrop.appendChild(shell);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.tabsEl = tabs;
    this.bodyEl = body;

    const win = doc.defaultView;
    if (win) {
      this.keydownHandler = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && this.isOpenState) {
          e.preventDefault();
          this.close();
        }
      };
      win.addEventListener('keydown', this.keydownHandler);
    }

    this.render();
  }

  update(state: CodexModalState): void {
    this.state = state;
    if (this.isOpenState) {
      this.render();
    }
  }

  open(initialTab?: CodexTabId): void {
    if (initialTab) {
      this.activeTab = initialTab;
    }
    this.highlightedWickId = null;
    this.highlightedWeaponId = null;
    this.backNav = null;
    this.isOpenState = true;
    this.backdropEl?.classList.add('is-open');
    this.render();
  }

  close(): void {
    if (!this.isOpenState) return;
    this.isOpenState = false;
    this.highlightedWickId = null;
    this.highlightedWeaponId = null;
    this.backNav = null;
    this.backdropEl?.classList.remove('is-open');
    this.callbacks.onClose?.();
  }

  toggle(): void {
    if (this.isOpenState) {
      this.close();
    } else {
      this.open();
    }
  }

  setTab(tab: CodexTabId): void {
    this.highlightedWickId = null;
    this.highlightedWeaponId = null;
    this.backNav = null;
    this.activeTab = tab;
    this.render();
  }

  private getTabLabel(tab: CodexTabId): string {
    switch (tab) {
      case 'hands':
        return '牌型与诀谱 (10)';
      case 'elements':
        return '元素与六大融合';
      case 'sects_seals':
        return '门派 2/3/5 与蜡封';
      case 'wicks':
        return `灯芯图鉴 (${WICKS.length})`;
      case 'market':
        return '夜市图鉴 (51)';
      case 'bosses_arenas':
        return '首领敌谱与斗场';
      case 'achievements':
        return `成就与卷宗 (${ACHIEVEMENTS.length})`;
    }
  }

  private prependBackBarIfNeeded(): void {
    if (!this.bodyEl || !this.backNav) return;
    const doc = this.bodyEl.ownerDocument;
    const bar = createEl(doc, 'div', 'iw-codex-back-bar');
    bar.dataset.backFromTab = this.backNav.fromTab;
    const backBtn = createEl(
      doc,
      'button',
      'iw-codex-back-btn',
      `← 返回「${this.backNav.fromLabel}」`,
    );
    backBtn.type = 'button';
    backBtn.dataset.action = 'codex-jump-back';
    backBtn.addEventListener('click', () => this.goBackFromJump());
    bar.append(
      backBtn,
      createEl(doc, 'span', undefined, '跨页直达定位 · 点此一键返回来源页签'),
    );
    this.bodyEl.appendChild(bar);
  }

  jumpToWickInCodex(
    wickId: string | null,
    pool: WickCodexPoolFilter = 'dual',
    sect: WickCodexSectFilter = 'all',
  ): void {
    if (this.activeTab !== 'wicks') {
      this.backNav = {
        fromTab: this.activeTab,
        fromLabel: this.getTabLabel(this.activeTab),
      };
    }
    this.activeTab = 'wicks';
    this.wickPool = pool;
    this.wickSect = sect;
    this.wickQuery = '';
    this.highlightedWickId = wickId;
    this.highlightedWeaponId = null;
    this.render();
    if (this.bodyEl) {
      const target = wickId
        ? (this.bodyEl.querySelector?.(`[data-wick-id="${wickId}"]`) as
            | HTMLElement
            | null
            | undefined)
        : null;
      if (target) {
        target.scrollIntoView?.({ block: 'nearest' });
      } else {
        this.bodyEl.scrollTop = 0;
      }
    }
  }

  jumpToWeaponInCodex(weaponId: string): void {
    if (this.activeTab !== 'market') {
      this.backNav = {
        fromTab: this.activeTab,
        fromLabel: this.getTabLabel(this.activeTab),
      };
    }
    this.activeTab = 'market';
    this.marketSection = 'weapons';
    this.marketRarity = 'all';
    this.marketQuery = '';
    this.highlightedWickId = null;
    this.highlightedWeaponId = weaponId;
    this.render();
    if (this.bodyEl) {
      const target = this.bodyEl.querySelector?.(`[data-weapon-id="${weaponId}"]`) as
        | HTMLElement
        | null
        | undefined;
      if (target) {
        target.scrollIntoView?.({ block: 'nearest' });
      } else {
        this.bodyEl.scrollTop = 0;
      }
    }
  }

  goBackFromJump(): void {
    if (!this.backNav) return;
    const prevTab = this.backNav.fromTab;
    this.backNav = null;
    this.highlightedWickId = null;
    this.highlightedWeaponId = null;
    this.activeTab = prevTab;
    this.render();
  }

  setMarketFilter(filter: {
    readonly section?: MarketCodexSection;
    readonly rarity?: MarketItemRarityFilter;
    readonly query?: string;
  }): void {
    this.highlightedWeaponId = null;
    if (filter.section !== undefined) this.marketSection = filter.section;
    if (filter.rarity !== undefined) this.marketRarity = filter.rarity;
    if (filter.query !== undefined) this.marketQuery = filter.query;
    if (this.activeTab === 'market') {
      this.renderMarketTabInPlace();
    }
  }

  setAchievementFilter(filter: {
    readonly category?: AchievementCodexCategoryFilter;
    readonly query?: string;
  }): void {
    if (filter.category !== undefined) this.achievementCategory = filter.category;
    if (filter.query !== undefined) this.achievementQuery = filter.query;
    if (this.activeTab === 'achievements') {
      this.renderAchievementsTabInPlace();
    }
  }

  setBossLampBand(band: BossCodexLampBand): void {
    this.bossLampBand = band;
    if (this.activeTab === 'bosses_arenas') {
      this.renderBossesAndArenasTabInPlace();
    }
  }

  setEnemyRoleFilter(role: EnemyCodexRoleFilter): void {
    this.enemyRoleFilter = role;
    if (this.activeTab === 'bosses_arenas') {
      this.renderBossesAndArenasTabInPlace();
    }
  }

  isOpen(): boolean {
    return this.isOpenState;
  }

  private render(): void {
    if (!this.tabsEl || !this.bodyEl) return;
    this.renderTabs();
    this.bodyEl.replaceChildren();

    this.prependBackBarIfNeeded();

    switch (this.activeTab) {
      case 'hands':
        this.renderHandsTab();
        break;
      case 'elements':
        this.renderElementsTab();
        break;
      case 'sects_seals':
        this.renderSectsAndSealsTab();
        break;
      case 'wicks':
        this.renderWicksTab();
        break;
      case 'market':
        this.renderMarketTab();
        break;
      case 'bosses_arenas':
        this.renderBossesAndArenasTab();
        break;
      case 'achievements':
        this.renderAchievementsTab();
        break;
    }
  }

  private renderTabs(): void {
    if (!this.tabsEl) return;
    const doc = this.tabsEl.ownerDocument;
    this.tabsEl.replaceChildren();

    const tabOrder: readonly CodexTabId[] = [
      'hands',
      'elements',
      'sects_seals',
      'wicks',
      'market',
      'bosses_arenas',
      'achievements',
    ];

    for (const id of tabOrder) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.activeTab === id ? ' is-active' : ''}`,
        this.getTabLabel(id),
      );
      btn.type = 'button';
      btn.addEventListener('click', () => this.setTab(id));
      this.tabsEl.appendChild(btn);
    }
  }

  private renderHandsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const entries = buildHandCodexEntries(this.state.manualLevels);

    this.bodyEl.appendChild(
      createEl(
        doc,
        'div',
        'iw-codex-rule-banner',
        '计分规则：仅「成牌」参与点数、蜡封与逐牌灯芯结算（虚线示意牌为伴随弃置牌，可主动触发墨封）。在夜市购买「秘籍卷轴」「大牌秘典」「宗师孤本」等 5 种分品阶卷轴即可永久提升牌型基础筹码与倍率。中夜反制（第 8 夜起）：打出对子及以上成牌法术命中「反弹」精英可将其沉默 3.5 秒；临爆前击杀自爆态「灯笼鬼」可借火清场炸伤周围非首领敌人。中夜双符灯（第 8/10/11/13 夜）：场中对角刷出互斥双灯（点一消一，站圈或冲刺穿圈点亮，不额外掉墨）——朱砂「破军灯」（近距出成牌亦可点亮）施 6 秒 1.25× 破甲易伤、破影伞盾与坚韧并沉默反弹 6 秒（首领免疫）；青玉「清街灯」清周围敌弹、击退减速、回满冲刺并享 3.5 秒移速/摸牌 +22%。',
      ),
    );

    const grid = createEl(doc, 'div', 'iw-codex-hand-list');
    for (const entry of entries) {
      const card = createEl(
        doc,
        'div',
        `iw-codex-hand-card${entry.level > 1 ? ' is-upgraded' : ''}`,
      );

      const top = createEl(doc, 'div', 'iw-codex-hand-top');
      const leftTitle = createEl(doc, 'div');
      leftTitle.style.display = 'flex';
      leftTitle.style.alignItems = 'center';
      leftTitle.style.gap = '6px';
      const nameEl = createEl(doc, 'strong', undefined, entry.name);
      nameEl.style.fontSize = '15px';
      const powerPill = createEl(doc, 'span', 'iw-tip-pill', entry.handPowerBadgeText);
      powerPill.style.borderColor = '#F2B35B';
      powerPill.style.color = '#FFE8B8';
      const feelPill = createEl(doc, 'span', 'iw-tip-pill', entry.spellFeelBadgeText);
      leftTitle.style.flexWrap = 'wrap';
      const lvPill = createEl(
        doc,
        'span',
        'iw-tip-pill',
        entry.inheritedFrom ? `Lv.${entry.level}(承)` : `Lv.${entry.level}`,
      );
      if (entry.inheritedFrom) {
        lvPill.title = `自身 Lv.${entry.ownLevel ?? 1}，继承「${HAND_BASE_STATS[entry.inheritedFrom].name}」Lv.${entry.level}`;
      }
      leftTitle.append(
        nameEl,
        lvPill,
        createEl(doc, 'span', 'iw-tip-pill', `成牌 ${entry.scoringCardCount} 张`),
        powerPill,
        feelPill,
      );

      const mathEl = createEl(doc, 'div');
      mathEl.style.display = 'flex';
      mathEl.style.alignItems = 'center';
      mathEl.style.gap = '5px';
      mathEl.style.flexShrink = '0';
      mathEl.style.whiteSpace = 'nowrap';
      mathEl.append(
        createEl(doc, 'span', 'iw-chip-badge', `${entry.currentChips}筹`),
        createEl(doc, 'span', undefined, '×'),
        createEl(doc, 'span', 'iw-mult-badge', `${entry.currentMult}倍`),
      );
      top.append(leftTitle, mathEl);

      const mid = createEl(doc, 'div');
      mid.style.display = 'flex';
      mid.style.alignItems = 'center';
      mid.style.justifyContent = 'space-between';
      mid.style.gap = '8px';

      const miniWrap = createEl(doc, 'div', 'iw-codex-mini-cards');
      for (const mc of entry.exampleCards) {
        const mcEl = createEl(
          doc,
          'div',
          `iw-mini-card${mc.isScoring ? '' : ' is-nonscoring'}`,
        );
        const rSpan = createEl(doc, 'span', undefined, String(mc.rank));
        rSpan.style.color = UI_THEME.elements[mc.element];
        mcEl.append(rSpan, createIconSpan(doc, renderElementSvg(mc.element, 14)));
        miniWrap.appendChild(mcEl);
      }

      const manualInfo = createEl(doc, 'div');
      manualInfo.style.textAlign = 'right';
      manualInfo.style.fontSize = '11px';
      const mName = createEl(doc, 'div', undefined, `${entry.manualName} · 秘籍卷轴`);
      mName.style.color = '#F2B35B';
      mName.style.fontWeight = '700';
      const mGrowth = createEl(doc, 'div', undefined, `每级 ${entry.nextLevelGrowthText}`);
      mGrowth.style.color = '#B8AC97';
      manualInfo.append(mName, mGrowth);

      mid.append(miniWrap, manualInfo);

      const desc = createEl(doc, 'div', undefined, entry.description);
      desc.style.fontSize = '11px';
      desc.style.color = '#D5CBB7';

      card.append(top, mid, desc);
      grid.appendChild(card);
    }

    this.bodyEl.appendChild(grid);
  }

  private renderElementsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const data = buildElementAndFusionCodex();

    this.bodyEl.appendChild(createEl(doc, 'div', 'iw-codex-rule-banner', data.fusionRuleSummary));

    const elGrid = createEl(doc, 'div', 'iw-codex-el-grid');
    for (const el of data.elements) {
      const card = createEl(doc, 'div', 'iw-codex-el-card');
      card.style.setProperty('--el-c', el.primaryColor);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const titleGroup = createEl(doc, 'div');
      titleGroup.style.display = 'flex';
      titleGroup.style.alignItems = 'center';
      titleGroup.style.gap = '6px';
      titleGroup.append(
        createIconSpan(doc, renderElementSvg(el.id, 20)),
        createEl(doc, 'strong', undefined, `${el.name} · ${el.spellName}`),
      );
      head.append(titleGroup, createEl(doc, 'span', 'iw-tip-pill', `×${el.spellMultiplier}`));

      const kwRow = createEl(doc, 'div', 'iw-tip-tags');
      kwRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', `符号：${el.symbolLabel}`));
      for (const kw of el.combatKeywords) {
        kwRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', kw));
      }

      const shortEl = createEl(doc, 'div', undefined, el.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, el.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      card.append(head, kwRow, shortEl, descEl);
      elGrid.appendChild(card);
    }

    const fusionTitle = createEl(doc, 'h3', 'iw-sb-h3', '六大双元素融合技（成牌双元各 ≥ 2 张触发）');
    const fusionGrid = createEl(doc, 'div', 'iw-codex-fusion-grid');
    for (const f of data.fusions) {
      const card = createEl(doc, 'div', 'iw-codex-fusion-card');
      card.style.setProperty('--f-c1', f.primaryColor);
      card.style.setProperty('--f-c2', f.secondaryColor);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const pairWrap = createEl(doc, 'div');
      pairWrap.style.display = 'flex';
      pairWrap.style.alignItems = 'center';
      pairWrap.style.gap = '5px';
      pairWrap.append(
        createIconSpan(doc, renderElementSvg(f.elements[0], 16)),
        createEl(doc, 'span', undefined, '+'),
        createIconSpan(doc, renderElementSvg(f.elements[1], 16)),
        createEl(doc, 'strong', undefined, f.name),
      );
      head.append(pairWrap, createEl(doc, 'span', 'iw-tip-pill', `系数 ×${f.spellMultiplier}`));

      const shortEl = createEl(doc, 'div', undefined, f.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, f.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      card.append(head, shortEl, descEl);
      if (f.exclusiveDualWickName && f.exclusiveDualWickId) {
        const jumpBtn = createEl(
          doc,
          'button',
          'iw-codex-jump-pill',
          `专属并蒂：${f.exclusiveDualWickName} →`,
        );
        jumpBtn.type = 'button';
        jumpBtn.dataset.jumpWickId = f.exclusiveDualWickId;
        jumpBtn.title = `跳转至灯芯图鉴高亮查看「${f.exclusiveDualWickName}」完整效果`;
        const targetId = f.exclusiveDualWickId;
        jumpBtn.addEventListener('click', () => {
          this.jumpToWickInCodex(targetId, 'dual');
        });
        card.appendChild(jumpBtn);
      }
      fusionGrid.appendChild(card);
    }

    const statusTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      `四大元素战地异常与基石联动（${data.elementalStatuses.length} 项）`,
    );
    const statusRule = createEl(doc, 'div', 'iw-codex-status-rule', data.statusCoexistenceRule);
    const statusGrid = createEl(doc, 'div', 'iw-codex-status-grid');
    for (const st of data.elementalStatuses) {
      const stCard = createEl(doc, 'div', 'iw-codex-status-card');
      stCard.dataset.statusId = st.id;
      stCard.style.setProperty('--st-c', st.accentColor);

      const stHead = createEl(doc, 'div', 'iw-codex-status-head');
      stHead.append(
        createEl(doc, 'span', 'iw-codex-status-name', st.name),
        createEl(doc, 'span', 'iw-codex-status-tag', st.tag),
      );
      stCard.append(
        stHead,
        createEl(doc, 'div', 'iw-codex-status-sources', `触发来源：${st.sourcesSummary}`),
        createEl(doc, 'div', 'iw-codex-status-mech', st.mechanicsSummary),
        createEl(doc, 'div', 'iw-codex-status-synergy', `联动：${st.synergyTip}`),
      );
      statusGrid.appendChild(stCard);
    }

    this.bodyEl.append(elGrid, fusionTitle, fusionGrid, statusTitle, statusRule, statusGrid);
  }

  private renderSectsAndSealsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const data = buildSectAndSealCodex();

    this.bodyEl.appendChild(createEl(doc, 'div', 'iw-codex-rule-banner', data.dualSectRuleSummary));

    const sectGrid = createEl(doc, 'div', 'iw-codex-sect-grid');
    for (const sect of data.sects) {
      const card = createEl(doc, 'div', 'iw-codex-sect-card');
      card.style.setProperty('--sect-c', sect.color);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const left = createEl(doc, 'div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.append(
        createIconSpan(doc, renderSectSvg(sect.id, 16)),
        createEl(doc, 'strong', undefined, sect.name),
      );
      head.append(
        left,
        createEl(
          doc,
          'span',
          'iw-tip-pill',
          sect.boundElement ? `绑定${sect.name.slice(0, 1)}牌/法术` : '全牌型通用',
        ),
      );

      const desc = createEl(doc, 'div', undefined, sect.description);
      desc.style.fontSize = '11px';
      desc.style.color = '#C9BFA9';

      const sigPill = createEl(
        doc,
        'div',
        'iw-tip-pill',
        `招牌牌型专精：${formatSectSignatureHands(sect)}`,
      );
      sigPill.style.alignSelf = 'flex-start';
      sigPill.style.borderColor = '#F2B35B';
      sigPill.style.color = '#FFE8B8';

      card.append(head, desc, sigPill);
      for (const tier of sect.tiers) {
        const tierRow = createEl(doc, 'div');
        tierRow.style.fontSize = '11px';
        const tierLabel = createEl(doc, 'strong', undefined, `[${tier.requiredCount}] ${tier.label}：`);
        tierLabel.style.color = '#F2B35B';
        tierRow.append(
          tierLabel,
          createEl(doc, 'span', undefined, tier.description),
        );
        card.appendChild(tierRow);
      }

      const sectWickCount = getSectWickCount(sect.id);
      const sectJumpBtn = createEl(
        doc,
        'button',
        'iw-codex-jump-pill',
        `查看${sect.name}灯芯 (${sectWickCount}) →`,
      );
      sectJumpBtn.type = 'button';
      sectJumpBtn.dataset.jumpSect = sect.id;
      sectJumpBtn.title = `跳转至灯芯图鉴筛选全部「${sect.name}」相关灯芯`;
      sectJumpBtn.addEventListener('click', () => {
        this.jumpToWickInCodex(null, 'all', sect.id);
      });
      card.appendChild(sectJumpBtn);

      sectGrid.appendChild(card);
    }

    const sealTitle = createEl(doc, 'h3', 'iw-sb-h3', '夜市四大蜡封（赋予单张符牌永久强化）');
    const sealGrid = createEl(doc, 'div', 'iw-codex-seal-grid');
    for (const seal of data.seals) {
      const card = createEl(doc, 'div', 'iw-codex-seal-card');
      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const left = createEl(doc, 'div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.append(
        createIconSpan(doc, renderSealSvg(seal.id, 16)),
        createEl(doc, 'strong', undefined, seal.name),
      );
      head.append(left, createEl(doc, 'span', 'iw-tip-pill', `${seal.price} 墨起`));

      const shortEl = createEl(doc, 'div', undefined, seal.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, seal.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      const flavorEl = createEl(doc, 'div', 'iw-tip-flavor', seal.flavor);
      card.append(head, shortEl, descEl, flavorEl);
      sealGrid.appendChild(card);
    }

    this.bodyEl.append(sectGrid, sealTitle, sealGrid);
  }

  private renderWicksTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const result = filterWickCodexEntries({
      pool: this.wickPool,
      sect: this.wickSect,
      query: this.wickQuery,
      unlockedWickIds: this.state.unlockedWickIds,
    });

    const filterBar = createEl(doc, 'div', 'iw-codex-filter-bar');

    const leftFilters = createEl(doc, 'div', 'iw-sb-row');
    const pools: readonly [WickCodexPoolFilter, string][] = [
      ['all', `全部 (${result.totalWicks})`],
      ['m1', `初阶常驻 (${result.m1Count})`],
      ['dual', `专属并蒂 (${result.dualCount})`],
      ['exclusive', `行者专属 (${result.exclusiveCount})`],
    ];
    for (const [poolId, label] of pools) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.wickPool === poolId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.wickPool = poolId;
      btn.addEventListener('click', () => {
        this.highlightedWickId = null;
        this.wickPool = poolId;
        this.renderWicksTabInPlace();
      });
      leftFilters.appendChild(btn);
    }

    const sects: readonly [WickCodexSectFilter, string][] = [
      ['all', '全门'],
      ['ember', '烬'],
      ['frost', '霜'],
      ['thunder', '雷'],
      ['shadow', '影'],
      ['misc', '杂'],
    ];
    for (const [sId, label] of sects) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.wickSect === sId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.highlightedWickId = null;
        this.wickSect = sId;
        this.renderWicksTabInPlace();
      });
      leftFilters.appendChild(btn);
    }

    const rightBox = createEl(doc, 'div', 'iw-sb-row');
    rightBox.appendChild(
      createEl(doc, 'span', 'iw-tip-pill', `已解锁 ${result.unlockedTotal} / ${result.totalWicks}`),
    );
    const search = createEl(doc, 'input', 'iw-codex-search');
    search.type = 'text';
    search.placeholder = '检索灯芯名或效果…';
    search.value = this.wickQuery;

    const wickGrid = createEl(doc, 'div', 'iw-codex-wick-grid');
    search.addEventListener('input', () => {
      this.highlightedWickId = null;
      this.wickQuery = search.value;
      this.populateWickGrid(wickGrid);
    });
    rightBox.appendChild(search);

    filterBar.append(leftFilters, rightBox);
    this.populateWickGrid(wickGrid);
    this.bodyEl.append(filterBar, wickGrid);
  }

  private renderWicksTabInPlace(): void {
    if (!this.bodyEl) return;
    this.bodyEl.replaceChildren();
    this.prependBackBarIfNeeded();
    this.renderWicksTab();
  }

  private populateWickGrid(grid: HTMLDivElement): void {
    const doc = grid.ownerDocument;
    const result = filterWickCodexEntries({
      pool: this.wickPool,
      sect: this.wickSect,
      query: this.wickQuery,
      unlockedWickIds: this.state.unlockedWickIds,
    });

    grid.replaceChildren();
    if (result.entries.length === 0) {
      grid.appendChild(createEl(doc, 'div', 'iw-drawer-row-muted', '未匹配到符合条件的灯芯。'));
      return;
    }

    for (const item of result.entries) {
      const { wick } = item;
      const color = getSectColor(wick.sect);
      const secColor = wick.secondarySect ? getSectColor(wick.secondarySect) : undefined;

      const isHighlighted = this.highlightedWickId === wick.id;
      const card = createEl(
        doc,
        'div',
        `iw-codex-wick-card${item.unlocked ? '' : ' is-locked'}${isHighlighted ? ' is-highlighted' : ''}`,
      );
      card.dataset.wickId = wick.id;
      card.style.setProperty('--w-c', color);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const left = createEl(doc, 'div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.append(
        createIconSpan(doc, renderWickGlyphSvg(wick.category, color, secColor, 20)),
        createEl(doc, 'strong', undefined, `${wick.name}${wick.inM1 ? ' ★' : ''}`),
      );
      if (wick.secondarySect) {
        left.appendChild(createIconSpan(doc, renderDualLotusSvg(wick.sect, wick.secondarySect, 15)));
      }
      if (isHighlighted) {
        left.appendChild(createEl(doc, 'span', 'iw-codex-highlight-pill', '✦ 刚跳转'));
      }
      head.append(left, createEl(doc, 'span', 'iw-tip-pill', `${wick.price} 墨`));

      const tags = createEl(doc, 'div', 'iw-tip-tags');
      tags.append(
        createEl(
          doc,
          'span',
          'iw-tip-pill',
          item.secondarySectName
            ? `并蒂 · ${item.primarySectName}+${item.secondarySectName}`
            : item.primarySectName,
        ),
        createEl(doc, 'span', 'iw-tip-pill', item.rarityLabel),
        createEl(doc, 'span', 'iw-tip-pill iw-codex-synergy-pill', item.synergyTag),
      );
      if (wick.exclusiveWalkerIds && wick.exclusiveWalkerIds.length > 0) {
        const walkerNames = wick.exclusiveWalkerIds
          .map((wid) => WALKERS_BY_ID[wid]?.name ?? '专属')
          .join('/');
        const exPill = createEl(doc, 'span', 'iw-tip-pill', `${walkerNames}专属`);
        exPill.style.borderColor = '#52C4A8';
        exPill.style.color = '#A6EFE0';
        tags.appendChild(exPill);
      }
      tags.appendChild(createEl(doc, 'span', 'iw-tip-pill', item.unlocked ? '已解锁' : '未解锁'));

      const shortEl = createEl(doc, 'div', undefined, wick.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, wick.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      card.append(head, tags, shortEl, descEl);

      if (!item.unlocked) {
        const hint = wick.unlockCondition ?? '首次触发元素融合解锁';
        const lockNote = createEl(doc, 'div', undefined, `解锁条件：${hint}`);
        lockNote.style.fontSize = '10px';
        lockNote.style.color = '#F2B35B';
        card.appendChild(lockNote);
      }

      grid.appendChild(card);
    }
  }

  private renderMarketTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const initial = buildNightMarketCodex({
      section: this.marketSection,
      rarity: this.marketRarity,
      query: this.marketQuery,
    });

    this.bodyEl.appendChild(
      createEl(doc, 'div', 'iw-codex-rule-banner', initial.phaseSummaryText),
    );

    const filtersWrap = createEl(doc, 'div', 'iw-codex-market-filters');

    // Row 1: Section buttons + Search input
    const row1 = createEl(doc, 'div', 'iw-codex-filter-bar');
    const sectionGroup = createEl(doc, 'div', 'iw-sb-row');
    const sections: readonly [MarketCodexSection, string][] = [
      ['all', `全部 (${initial.totalEntries})`],
      ['items', `属性器物 (${initial.totalItems})`],
      ['weapons', `兵刃 T1–T4 (${initial.totalWeapons})`],
      ['packs', `符牌包 (${initial.totalCardPacks})`],
      ['manuals', `秘籍卷轴 (${initial.totalManualPacks})`],
    ];
    for (const [secId, label] of sections) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.marketSection === secId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.marketSection = secId;
      btn.addEventListener('click', () => {
        this.highlightedWeaponId = null;
        this.marketSection = secId;
        this.renderMarketTabInPlace();
      });
      sectionGroup.appendChild(btn);
    }

    const search = createEl(doc, 'input', 'iw-codex-search');
    search.type = 'text';
    search.placeholder = '搜器物/兵刃/符牌包/秘籍…';
    search.value = this.marketQuery;
    row1.append(sectionGroup, search);

    // Row 2: Rarity pills (or T1–T4 note when browsing weapons) + live count badge
    const row2 = createEl(doc, 'div', 'iw-codex-filter-bar');
    const rarityGroup = createEl(doc, 'div', 'iw-sb-row');
    if (this.marketSection === 'weapons') {
      rarityGroup.appendChild(
        createEl(
          doc,
          'span',
          'iw-tip-pill iw-codex-weapons-tier-note',
          '兵刃按 T1–T4 合成升阶，不按品阶区分',
        ),
      );
    } else {
      const rarities: readonly [MarketItemRarityFilter, string][] = [
        ['all', '全品阶'],
        ['legendary', '绝品'],
        ['rare', '珍品'],
        ['uncommon', '良品'],
        ['common', '凡品'],
      ];
      for (const [rarityId, label] of rarities) {
        const btn = createEl(
          doc,
          'button',
          `iw-btn-ghost${this.marketRarity === rarityId ? ' is-active' : ''}`,
          label,
        );
        btn.type = 'button';
        btn.dataset.marketRarity = rarityId;
        btn.addEventListener('click', () => {
          this.highlightedWeaponId = null;
          this.marketRarity = rarityId;
          this.renderMarketTabInPlace();
        });
        rarityGroup.appendChild(btn);
      }
    }

    const countBadgeEl = createEl(
      doc,
      'span',
      'iw-tip-pill iw-codex-market-count',
      `显示 ${initial.matchedCount} / ${initial.totalEntries} 条`,
    );
    row2.append(rarityGroup, countBadgeEl);

    filtersWrap.append(row1, row2);

    const marketResultsEl = createEl(doc, 'div', 'iw-codex-market-results');
    search.addEventListener('input', () => {
      this.highlightedWeaponId = null;
      this.marketQuery = search.value;
      this.populateMarketResults(marketResultsEl, countBadgeEl);
    });

    this.populateMarketResults(marketResultsEl, countBadgeEl);
    this.bodyEl.append(filtersWrap, marketResultsEl);
  }

  private renderMarketTabInPlace(): void {
    if (!this.bodyEl) return;
    this.bodyEl.replaceChildren();
    this.prependBackBarIfNeeded();
    this.renderMarketTab();
  }

  private populateMarketResults(
    resultsEl: HTMLDivElement,
    countBadgeEl: HTMLSpanElement,
  ): void {
    const doc = resultsEl.ownerDocument;
    const codex = buildNightMarketCodex({
      section: this.marketSection,
      rarity: this.marketRarity,
      query: this.marketQuery,
    });

    countBadgeEl.textContent = `显示 ${codex.matchedCount} / ${codex.totalEntries} 条`;
    resultsEl.replaceChildren();

    if (codex.matchedCount === 0) {
      resultsEl.appendChild(
        createEl(doc, 'div', 'iw-codex-market-empty', '未找到匹配的夜市商品，请调整筛选条件。'),
      );
      return;
    }

    // 1. 属性器物（32）
    if (codex.items.length > 0) {
      const heading =
        codex.items.length === codex.totalItems
          ? `属性器物（${codex.totalItems}）`
          : `属性器物（${codex.items.length} / ${codex.totalItems}）`;
      resultsEl.appendChild(createEl(doc, 'h3', 'iw-sb-h3 iw-codex-section-title', heading));

      const grid = createEl(doc, 'div', 'iw-codex-market-grid');
      for (const entry of codex.items) {
        const { item } = entry;
        const card = createEl(
          doc,
          'div',
          `iw-codex-market-card${entry.isLegendary ? ' is-legendary' : ''}`,
        );
        card.style.setProperty('--m-c', entry.accentColor);

        const head = createEl(doc, 'div', 'iw-codex-hand-top');
        head.append(
          createEl(doc, 'strong', 'iw-codex-market-name', item.name),
          createEl(doc, 'span', 'iw-tip-pill iw-codex-price-pill', `${item.price} 墨`),
        );

        const metaTags = createEl(doc, 'div', 'iw-tip-tags');
        const rarityPill = createEl(doc, 'span', 'iw-tip-pill', entry.rarityLabel);
        rarityPill.style.borderColor = entry.accentColor;
        metaTags.append(
          rarityPill,
          createEl(doc, 'span', 'iw-tip-pill', entry.minNightLabel),
          createEl(doc, 'span', 'iw-tip-pill', entry.limitLabel),
        );

        card.append(head, metaTags);

        if (item.synergyTag || entry.affinitySectNames.length > 0) {
          const synTags = createEl(doc, 'div', 'iw-tip-tags');
          if (item.synergyTag) {
            synTags.appendChild(
              createEl(doc, 'span', 'iw-tip-pill iw-codex-synergy-pill', item.synergyTag),
            );
          }
          for (const sectName of entry.affinitySectNames) {
            synTags.appendChild(createEl(doc, 'span', 'iw-tip-pill', sectName));
          }
          card.appendChild(synTags);
        }

        if (item.pros.length > 0 || item.cons.length > 0) {
          const statsRow = createEl(doc, 'div', 'iw-shelf-stats');
          for (const pro of item.pros) {
            statsRow.appendChild(createEl(doc, 'span', 'iw-stat-pro', pro));
          }
          for (const con of item.cons) {
            statsRow.appendChild(createEl(doc, 'span', 'iw-stat-con', con));
          }
          card.appendChild(statsRow);
        }

        card.append(
          createEl(doc, 'div', 'iw-codex-market-effect', item.shortEffect),
          createEl(doc, 'div', 'iw-tip-flavor', item.flavor),
        );
        grid.appendChild(card);
      }
      resultsEl.appendChild(grid);
    }

    // 2. 兵刃成长曲线 T1→T4（8）
    if (codex.weapons.length > 0) {
      const heading =
        codex.weapons.length === codex.totalWeapons
          ? `兵刃成长曲线 T1→T4（${codex.totalWeapons}）`
          : `兵刃成长曲线 T1→T4（${codex.weapons.length} / ${codex.totalWeapons}）`;
      resultsEl.appendChild(createEl(doc, 'h3', 'iw-sb-h3 iw-codex-section-title', heading));

      const grid = createEl(doc, 'div', 'iw-codex-weapon-grid');
      for (const entry of codex.weapons) {
        const { spec } = entry;
        const isHighlighted = this.highlightedWeaponId === spec.id;
        const card = createEl(
          doc,
          'div',
          `iw-codex-weapon-card${isHighlighted ? ' is-highlighted' : ''}`,
        );
        card.dataset.weaponId = spec.id;

        const head = createEl(doc, 'div', 'iw-codex-hand-top');
        const left = createEl(doc, 'div');
        left.style.display = 'flex';
        left.style.alignItems = 'center';
        left.style.gap = '6px';
        left.append(
          createEl(doc, 'strong', 'iw-codex-market-name', spec.name),
          createEl(doc, 'span', 'iw-tip-pill iw-codex-synergy-pill', spec.roleTag),
        );
        if (isHighlighted) {
          left.appendChild(createEl(doc, 'span', 'iw-codex-highlight-pill', '✦ 刚跳转'));
        }
        head.append(
          left,
          createEl(doc, 'span', 'iw-tip-pill iw-codex-price-pill', `T1 起 ${spec.basePrice} 墨`),
        );

        card.appendChild(head);

        if (entry.affinitySectNames.length > 0) {
          const sectRow = createEl(doc, 'div', 'iw-tip-tags');
          for (const sectName of entry.affinitySectNames) {
            sectRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', sectName));
          }
          card.appendChild(sectRow);
        }

        card.appendChild(createEl(doc, 'div', 'iw-codex-market-effect', spec.shortEffect));

        const tiersGrid = createEl(doc, 'div', 'iw-codex-weapon-tiers');
        for (const t of entry.tiers) {
          const tierAccent = WEAPON_TIER_ACCENTS[t.tier];
          const cell = createEl(doc, 'div', `iw-codex-tier-cell is-tier-${t.tier}`);
          cell.style.setProperty('--t-c', tierAccent);

          const tHead = createEl(doc, 'div', 'iw-codex-tier-head');
          tHead.append(
            createEl(doc, 'span', undefined, `T${t.tier}`),
            createEl(doc, 'span', 'iw-codex-tier-cd', `${t.cooldownSec}s`),
          );
          cell.append(
            tHead,
            createEl(doc, 'div', 'iw-codex-tier-dmg', `${t.damage} 伤`),
            createEl(doc, 'div', 'iw-codex-tier-perk', t.perk),
          );
          tiersGrid.appendChild(cell);
        }
        card.append(tiersGrid, createEl(doc, 'div', 'iw-tip-flavor', spec.flavor));
        grid.appendChild(card);
      }
      resultsEl.appendChild(grid);
    }

    // 3. 专精符牌包（6）
    if (codex.cardPacks.length > 0) {
      const heading =
        codex.cardPacks.length === codex.totalCardPacks
          ? `专精符牌包（${codex.totalCardPacks}）`
          : `专精符牌包（${codex.cardPacks.length} / ${codex.totalCardPacks}）`;
      resultsEl.appendChild(createEl(doc, 'h3', 'iw-sb-h3 iw-codex-section-title', heading));

      const grid = createEl(doc, 'div', 'iw-codex-market-grid');
      for (const entry of codex.cardPacks) {
        const { pack } = entry;
        const card = createEl(
          doc,
          'div',
          `iw-codex-market-card${entry.isLegendary ? ' is-legendary' : ''}`,
        );
        card.style.setProperty('--m-c', entry.accentColor);

        const head = createEl(doc, 'div', 'iw-codex-hand-top');
        head.append(
          createEl(doc, 'strong', 'iw-codex-market-name', pack.name),
          createEl(doc, 'span', 'iw-tip-pill iw-codex-price-pill', `${pack.price} 墨`),
        );

        const metaTags = createEl(doc, 'div', 'iw-tip-tags');
        const rarityPill = createEl(doc, 'span', 'iw-tip-pill', entry.rarityLabel);
        rarityPill.style.borderColor = entry.accentColor;
        metaTags.append(
          rarityPill,
          createEl(doc, 'span', 'iw-tip-pill', entry.minNightLabel),
          createEl(doc, 'span', 'iw-tip-pill', entry.pickSummary),
        );

        const synTags = createEl(doc, 'div', 'iw-tip-tags');
        synTags.appendChild(
          createEl(doc, 'span', 'iw-tip-pill iw-codex-synergy-pill', pack.synergyTag),
        );
        for (const sectName of entry.affinitySectNames) {
          synTags.appendChild(createEl(doc, 'span', 'iw-tip-pill', sectName));
        }

        card.append(
          head,
          metaTags,
          synTags,
          createEl(doc, 'div', 'iw-codex-market-effect', pack.shortEffect),
          createEl(doc, 'div', 'iw-tip-flavor', pack.flavor),
        );
        grid.appendChild(card);
      }
      resultsEl.appendChild(grid);
    }

    // 4. 秘籍卷轴（5）
    if (codex.manualPacks.length > 0) {
      const heading =
        codex.manualPacks.length === codex.totalManualPacks
          ? `秘籍卷轴（${codex.totalManualPacks}）`
          : `秘籍卷轴（${codex.manualPacks.length} / ${codex.totalManualPacks}）`;
      resultsEl.appendChild(createEl(doc, 'h3', 'iw-sb-h3 iw-codex-section-title', heading));

      const grid = createEl(doc, 'div', 'iw-codex-market-grid');
      for (const entry of codex.manualPacks) {
        const { pack } = entry;
        const card = createEl(
          doc,
          'div',
          `iw-codex-market-card${entry.isLegendary ? ' is-legendary' : ''}`,
        );
        card.style.setProperty('--m-c', entry.accentColor);

        const head = createEl(doc, 'div', 'iw-codex-hand-top');
        head.append(
          createEl(doc, 'strong', 'iw-codex-market-name', pack.name),
          createEl(doc, 'span', 'iw-tip-pill iw-codex-price-pill', `${pack.price} 墨`),
        );

        const metaTags = createEl(doc, 'div', 'iw-tip-tags');
        const rarityPill = createEl(doc, 'span', 'iw-tip-pill', entry.rarityLabel);
        rarityPill.style.borderColor = entry.accentColor;
        metaTags.append(
          rarityPill,
          createEl(doc, 'span', 'iw-tip-pill', entry.minNightLabel),
          createEl(doc, 'span', 'iw-tip-pill', entry.pickSummary),
        );

        const synTags = createEl(doc, 'div', 'iw-tip-tags');
        synTags.appendChild(
          createEl(doc, 'span', 'iw-tip-pill iw-codex-synergy-pill', pack.synergyTag),
        );
        if (entry.restrictionBadge) {
          synTags.appendChild(
            createEl(doc, 'span', 'iw-tip-pill iw-codex-restrict-pill', entry.restrictionBadge),
          );
        }
        for (const sectName of entry.affinitySectNames) {
          synTags.appendChild(createEl(doc, 'span', 'iw-tip-pill', sectName));
        }

        card.append(
          head,
          metaTags,
          synTags,
          createEl(doc, 'div', 'iw-codex-market-effect', pack.shortEffect),
          createEl(doc, 'div', 'iw-tip-flavor', pack.flavor),
        );
        grid.appendChild(card);
      }
      resultsEl.appendChild(grid);
    }
  }

  private renderAchievementsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const initial = buildAchievementCodex({
      category: this.achievementCategory,
      query: this.achievementQuery,
      unlockedAchievementIds: this.state.unlockedAchievementIds,
      lifetimeStats: this.state.lifetimeStats,
      highestClearedLampByWalker: this.state.highestClearedLampByWalker,
    });

    // 1. 总览与生涯卷宗区块
    const overview = createEl(doc, 'div', 'iw-codex-ach-overview');
    const overviewTop = createEl(doc, 'div', 'iw-codex-ach-overview-top');
    const progressTitle = this.state.unlockedAchievementIds
      ? `成就达成进度：${initial.unlockedCount} / ${initial.totalCount} 项（${initial.completionPct}%）`
      : `全部局外成就总览（共 ${initial.totalCount} 项 · 解锁 6 位行者、1 套起始牌组、2 把兵刃与 8 枚灯芯）`;
    overviewTop.append(
      createEl(doc, 'span', undefined, progressTitle),
      createEl(
        doc,
        'span',
        'iw-tip-pill',
        this.state.unlockedAchievementIds
          ? `未达成 ${initial.totalCount - initial.unlockedCount} 项`
          : '单局结算自动入账',
      ),
    );
    overview.appendChild(overviewTop);

    if (this.state.unlockedAchievementIds) {
      const bar = createEl(doc, 'div', 'iw-codex-ach-bar');
      const fill = createEl(doc, 'div', 'iw-codex-ach-bar-fill');
      fill.style.width = `${initial.completionPct}%`;
      bar.appendChild(fill);
      overview.appendChild(bar);
    }

    if (initial.dossierCards.length > 0) {
      const dossierGrid = createEl(doc, 'div', 'iw-codex-dossier-grid');
      for (const cardData of initial.dossierCards) {
        const card = createEl(doc, 'div', 'iw-codex-dossier-card');
        card.append(
          createEl(doc, 'span', 'iw-codex-dossier-label', cardData.label),
          createEl(doc, 'span', 'iw-codex-dossier-value', cardData.value),
          createEl(doc, 'span', 'iw-codex-dossier-note', cardData.note),
        );
        dossierGrid.appendChild(card);
      }
      overview.appendChild(dossierGrid);
    }

    if (initial.walkerLampBadges.length > 0) {
      const lampRow = createEl(doc, 'div', 'iw-codex-walker-lamp-row');
      lampRow.appendChild(createEl(doc, 'span', 'iw-codex-dossier-label', '七行者灯阶：'));
      for (const wb of initial.walkerLampBadges) {
        const pill = createEl(
          doc,
          'span',
          `iw-codex-walker-lamp-pill${wb.highestClearedTier > 0 ? ' is-cleared' : ''}`,
        );
        pill.style.setProperty('--wl-c', wb.accentColor);
        pill.append(
          createEl(doc, 'span', undefined, wb.name),
          createEl(doc, 'span', 'iw-codex-walker-lamp-tier', wb.statusText),
        );
        lampRow.appendChild(pill);
      }
      overview.appendChild(lampRow);
    }

    this.bodyEl.appendChild(overview);

    // 2. 分类筛选栏 + 保焦搜索框 + 计数胶囊
    const filterBar = createEl(doc, 'div', 'iw-codex-filter-bar');
    const catGroup = createEl(doc, 'div', 'iw-sb-row');
    const categories: readonly [AchievementCodexCategoryFilter, string][] = [
      ['all', `全部 (${initial.totalCount})`],
      ['milestone', `里程碑 (${initial.categoryCounts.milestone})`],
      ['walker', `行者解锁 (${initial.categoryCounts.walker})`],
      ['wick', `灯芯解锁 (${initial.categoryCounts.wick})`],
      ['mastery', `宗师试炼 (${initial.categoryCounts.mastery})`],
    ];
    for (const [catId, label] of categories) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.achievementCategory === catId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.achievementCategory = catId;
      btn.addEventListener('click', () => {
        this.achievementCategory = catId;
        this.renderAchievementsTabInPlace();
      });
      catGroup.appendChild(btn);
    }

    const rightControls = createEl(doc, 'div', 'iw-sb-row');
    const search = createEl(doc, 'input', 'iw-codex-search');
    search.type = 'text';
    search.placeholder = '搜成就名、条件或解锁奖励…';
    search.value = this.achievementQuery;

    const countBadgeEl = createEl(
      doc,
      'span',
      'iw-tip-pill iw-codex-ach-count',
      `显示 ${initial.matchedCount} / ${initial.totalCount} 项`,
    );
    rightControls.append(search, countBadgeEl);
    filterBar.append(catGroup, rightControls);

    const resultsEl = createEl(doc, 'div', 'iw-codex-ach-results');
    search.addEventListener('input', () => {
      this.achievementQuery = search.value;
      this.populateAchievementResults(resultsEl, countBadgeEl);
    });

    this.populateAchievementResults(resultsEl, countBadgeEl);
    this.bodyEl.append(filterBar, resultsEl);
  }

  private renderAchievementsTabInPlace(): void {
    if (!this.bodyEl) return;
    this.bodyEl.replaceChildren();
    this.renderAchievementsTab();
  }

  private populateAchievementResults(
    resultsEl: HTMLDivElement,
    countBadgeEl: HTMLSpanElement,
  ): void {
    const doc = resultsEl.ownerDocument;
    const codex = buildAchievementCodex({
      category: this.achievementCategory,
      query: this.achievementQuery,
      unlockedAchievementIds: this.state.unlockedAchievementIds,
      lifetimeStats: this.state.lifetimeStats,
      highestClearedLampByWalker: this.state.highestClearedLampByWalker,
    });

    countBadgeEl.textContent = `显示 ${codex.matchedCount} / ${codex.totalCount} 项`;
    resultsEl.replaceChildren();

    if (codex.matchedCount === 0) {
      resultsEl.appendChild(
        createEl(doc, 'div', 'iw-codex-market-empty', '未找到匹配的成就条目，请调整筛选条件。'),
      );
      return;
    }

    const grid = createEl(doc, 'div', 'iw-codex-ach-grid');
    for (const entry of codex.entries) {
      const { achievement } = entry;
      const card = createEl(
        doc,
        'div',
        `iw-codex-ach-card${entry.unlocked ? ' is-unlocked' : ' is-locked'}`,
      );
      card.style.setProperty('--a-c', entry.accentColor);

      const head = createEl(doc, 'div', 'iw-codex-ach-head');
      const nameWrap = createEl(doc, 'div', 'iw-codex-ach-name-wrap');
      nameWrap.append(
        createEl(doc, 'strong', 'iw-codex-market-name', achievement.name),
        createEl(doc, 'span', 'iw-tip-pill', entry.categoryLabel),
      );
      const statusPill = createEl(
        doc,
        'span',
        `iw-codex-ach-status${entry.unlocked ? ' is-unlocked' : ' is-locked'}`,
        entry.unlocked ? '✦ 已达成' : '未达成',
      );
      head.append(nameWrap, statusPill);
      card.append(head, createEl(doc, 'div', 'iw-codex-ach-desc', achievement.description));

      if (entry.progress) {
        const meterWrap = createEl(doc, 'div', 'iw-codex-ach-meter-wrap');
        meterWrap.appendChild(
          createEl(doc, 'div', 'iw-codex-ach-meter-label', entry.progress.label),
        );
        const bar = createEl(doc, 'div', 'iw-codex-ach-bar');
        const fill = createEl(doc, 'div', 'iw-codex-ach-bar-fill');
        fill.style.width = `${Math.round(entry.progress.ratio * 100)}%`;
        bar.appendChild(fill);
        meterWrap.appendChild(bar);
        card.appendChild(meterWrap);
      }

      const rewardsRow = createEl(doc, 'div', 'iw-tip-tags');
      for (const reward of entry.rewards) {
        if (reward.kind === 'wick' && (reward.targetId || reward.targetPool)) {
          const jumpBtn = createEl(
            doc,
            'button',
            'iw-codex-jump-pill iw-codex-ach-reward-jump',
            `${reward.label} →`,
          );
          jumpBtn.type = 'button';
          if (reward.targetId) {
            jumpBtn.dataset.jumpWickId = reward.targetId;
          } else if (reward.targetPool) {
            jumpBtn.dataset.jumpWickPool = reward.targetPool;
          }
          jumpBtn.title = reward.detailTitle
            ? `${reward.detailTitle}（点击直达灯芯图鉴）`
            : '点击直达灯芯图鉴查看详情';
          jumpBtn.addEventListener('click', () => {
            this.jumpToWickInCodex(reward.targetId ?? null, reward.targetPool ?? 'all', 'all');
          });
          rewardsRow.appendChild(jumpBtn);
        } else if (reward.kind === 'weapon' && reward.targetId) {
          const weaponTargetId = reward.targetId;
          const jumpBtn = createEl(
            doc,
            'button',
            'iw-codex-jump-pill iw-codex-ach-reward-jump',
            `${reward.label} →`,
          );
          jumpBtn.type = 'button';
          jumpBtn.dataset.jumpWeaponId = weaponTargetId;
          jumpBtn.title = '点击直达夜市兵刃图鉴高亮查看 T1–T4 曲线';
          jumpBtn.addEventListener('click', () => {
            this.jumpToWeaponInCodex(weaponTargetId);
          });
          rewardsRow.appendChild(jumpBtn);
        } else {
          const rPill = createEl(doc, 'span', 'iw-tip-pill iw-codex-ach-reward-pill', reward.label);
          if (reward.detailTitle) {
            rPill.title = reward.detailTitle;
          }
          rewardsRow.appendChild(rPill);
        }
      }
      card.appendChild(rewardsRow);

      grid.appendChild(card);
    }
    resultsEl.appendChild(grid);
  }

  private renderBossesAndArenasTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const data = buildBossAndArenaCodex(this.bossLampBand);

    // 1. 顶部灯阶档位实时换算栏
    const toolbar = createEl(doc, 'div', 'iw-codex-boss-toolbar');
    const bandGroup = createEl(doc, 'div', 'iw-codex-boss-band-group');
    const bandDefs: readonly [BossCodexLampBand, string][] = [
      ['standard', '灯阶 1–6 · 常规'],
      ['high_lamp', '灯阶 7–9 · 高灯变招'],
      ['eternal_night', '灯阶 10 · 墨海永夜'],
    ];
    for (const [bandId, label] of bandDefs) {
      const active = data.lampBand === bandId;
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${active ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.bossLampBand = bandId;
      btn.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (this.bossLampBand === bandId) return;
        this.bossLampBand = bandId;
        this.renderBossesAndArenasTabInPlace();
      });
      bandGroup.appendChild(btn);
    }
    const summaryEl = createEl(doc, 'span', 'iw-codex-boss-band-summary', data.lampBandSummary);
    toolbar.append(bandGroup, summaryEl);

    // 2. 三大夜域首领速查卡片
    const bossTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      `三大夜域首领（${data.lampBandTitle} · 所有首领均带单发 ${data.bosses[0]?.singleHitCapPct ?? 35}% 血量上限）`,
    );
    const bossGrid = createEl(doc, 'div', 'iw-codex-boss-grid');
    for (const boss of data.bosses) {
      const card = createEl(
        doc,
        'div',
        `iw-codex-boss-card${boss.highLampActive ? ' is-high-lamp' : ''}`,
      );
      card.dataset.bossId = boss.id;
      card.style.setProperty('--b-c', boss.accentColor);

      const head = createEl(doc, 'div', 'iw-codex-boss-head');
      head.append(
        createEl(doc, 'span', 'iw-codex-boss-name', boss.name),
        createEl(doc, 'span', 'iw-tip-pill', `第 ${boss.night} 夜 · ${boss.phaseThresholdsText}`),
      );

      const stats = createEl(doc, 'div', 'iw-codex-boss-stats');
      const addStat = (label: string, val: string, scaled = false) => {
        const cell = createEl(doc, 'div', 'iw-codex-boss-stat');
        cell.append(
          createEl(doc, 'span', 'iw-codex-boss-stat-label', label),
          createEl(doc, 'span', `iw-codex-boss-stat-val${scaled ? ' is-scaled' : ''}`, val),
        );
        stats.appendChild(cell);
      };
      addStat('首领生命', boss.scaledMaxHp.toLocaleString('en-US'), boss.highLampActive);
      addStat(
        `单发上限 (${boss.singleHitCapPct}%)`,
        boss.singleCastCapDamage.toLocaleString('en-US'),
        boss.highLampActive,
      );
      addStat('破防易伤窗', boss.exposeWindowText);
      addStat('斩首赏金', `+${boss.killInkDrops} 墨（无衰减）`);

      const patternList = createEl(doc, 'div', 'iw-codex-boss-patterns');
      for (const p of boss.regularPatterns) {
        patternList.appendChild(createEl(doc, 'div', undefined, `· ${p}`));
      }

      const variantBox = createEl(
        doc,
        'div',
        `iw-codex-boss-variant${boss.highLampActive ? ' is-active' : ''}`,
      );
      const variantHead = createEl(doc, 'div', 'iw-codex-boss-variant-head');
      variantHead.append(
        createEl(doc, 'span', undefined, boss.highLampVariantTitle),
        createEl(
          doc,
          'span',
          'iw-codex-boss-variant-tag',
          boss.highLampActive ? '✦ 当前灯阶生效' : '灯阶 7 解锁',
        ),
      );
      variantBox.append(
        variantHead,
        createEl(doc, 'div', 'iw-codex-boss-variant-desc', boss.highLampVariantDetail),
      );

      const prepEl = createEl(doc, 'div', 'iw-codex-boss-prep', `备战：${boss.prepAdvice}`);
      card.append(head, stats, patternList, variantBox, prepEl);
      bossGrid.appendChild(card);
    }

    // 3. 斗场地形格局速查（单源适配全部斗场地图）
    const arenaTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      `斗场地形格局（${data.arenas.length} 张 · 选人页可随时切换，每日挑战固定宣纸古庭）`,
    );
    const arenaGrid = createEl(doc, 'div', 'iw-codex-arena-grid');
    for (const arena of data.arenas) {
      const card = createEl(doc, 'div', 'iw-codex-arena-card');
      card.dataset.arenaId = arena.id;
      card.style.setProperty('--m-c', arena.accentColor);

      const head = createEl(doc, 'div', 'iw-codex-arena-head');
      const nameWrap = createEl(doc, 'div', 'iw-codex-arena-name-wrap');
      nameWrap.append(
        createIconSpan(doc, renderArenaMapSvg(arena.id, 22)),
        createEl(doc, 'strong', 'iw-codex-market-name', arena.name),
      );
      const tagRow = createEl(doc, 'div', 'iw-tip-tags');
      tagRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', arena.dimensionsLabel));
      for (const t of arena.tags) {
        if (t !== arena.dimensionsLabel) {
          tagRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', t));
        }
      }
      head.append(nameWrap, tagRow);

      card.append(
        head,
        createEl(doc, 'div', 'iw-codex-arena-rule', arena.ruleSummary),
        createEl(doc, 'div', 'iw-codex-arena-tip', `战术：${arena.tacticalTip}`),
      );
      arenaGrid.appendChild(card);
    }

    // 4. 局内三大战术符灯
    const mechTitle = createEl(doc, 'h3', 'iw-sb-h3', '局内三大符灯与战中反制');
    const mechGrid = createEl(doc, 'div', 'iw-codex-mech-grid');
    for (const mech of data.mechanics) {
      const card = createEl(doc, 'div', 'iw-codex-mech-card');
      card.style.setProperty('--mc-c', mech.accentColor);
      const head = createEl(doc, 'div', 'iw-codex-mech-head');
      head.append(
        createEl(doc, 'span', undefined, mech.name),
        createEl(doc, 'span', 'iw-tip-pill', mech.nightsLabel),
      );
      card.append(head, createEl(doc, 'div', 'iw-codex-mech-desc', mech.summary));
      mechGrid.appendChild(card);
    }

    // 5. 夜域墨灵敌谱（10 种常规/新登场敌种 · 单源读取 ENEMY_DEFS 与波次表）
    const maxEnemyDebutNight = data.enemies.reduce(
      (maxN, e) => (e.debutNight > maxN ? e.debutNight : maxN),
      1,
    );
    const enemyHeader = createEl(doc, 'div', 'iw-codex-enemy-header');
    enemyHeader.append(
      createEl(
        doc,
        'h3',
        'iw-sb-h3',
        `夜域墨灵敌谱（${data.enemies.length} 种 · 第 1–${maxEnemyDebutNight} 夜悉数登场）`,
      ),
      createEl(doc, 'span', 'iw-codex-enemy-scaling', data.enemyLampScalingSummary),
    );

    const roleCounts = {
      all: data.enemies.length,
      melee_rush: data.enemies.filter((e) => e.roleCategory === 'melee_rush').length,
      ranged_air: data.enemies.filter((e) => e.roleCategory === 'ranged_air').length,
      special_support: data.enemies.filter((e) => e.roleCategory === 'special_support').length,
    };
    const roleFilterDefs: readonly [EnemyCodexRoleFilter, string][] = [
      ['all', `全部 (${roleCounts.all})`],
      ['melee_rush', `近战突进 (${roleCounts.melee_rush})`],
      ['ranged_air', `浮空远射 (${roleCounts.ranged_air})`],
      ['special_support', `特化辅助 (${roleCounts.special_support})`],
    ];
    const enemyFilterBar = createEl(doc, 'div', 'iw-codex-enemy-filters');
    const enemyGrid = createEl(doc, 'div', 'iw-codex-enemy-grid');
    const roleButtons: HTMLButtonElement[] = [];

    const populateEnemyGrid = () => {
      const filtered = filterEnemyCodexEntries(data.enemies, this.enemyRoleFilter);
      for (const b of roleButtons) {
        const active = b.dataset.enemyRole === this.enemyRoleFilter;
        b.classList.toggle('is-active', active);
        b.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      }
      this.renderEnemyCards(enemyGrid, filtered);
    };

    for (const [roleId, label] of roleFilterDefs) {
      const active = this.enemyRoleFilter === roleId;
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${active ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.enemyRole = roleId;
      btn.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (this.enemyRoleFilter === roleId) return;
        this.enemyRoleFilter = roleId;
        populateEnemyGrid();
      });
      roleButtons.push(btn);
      enemyFilterBar.appendChild(btn);
    }
    populateEnemyGrid();

    // 6. 四大精英词缀速查（常规第 4 夜起登场 · 单源对齐 ALL_ENEMY_AFFIXES 与 CombatSim）
    const affixHeader = createEl(doc, 'div', 'iw-codex-affix-header');
    affixHeader.append(
      createEl(
        doc,
        'h3',
        'iw-sb-h3',
        `四大精英词缀（常规第 ${data.eliteFirstNight} 夜起 · 精英 2.4× 血量 / 1.25× 伤害 / +8% 移速）`,
      ),
      createEl(
        doc,
        'span',
        `iw-codex-affix-rule${data.dualAffixEliteRatePct > 0 ? ' is-dual-active' : ''}`,
        data.eliteRuleSummary,
      ),
    );
    const affixGrid = createEl(doc, 'div', 'iw-codex-affix-grid');
    for (const affix of data.eliteAffixes) {
      const card = createEl(doc, 'div', 'iw-codex-affix-card');
      card.dataset.affixId = affix.id;
      card.style.setProperty('--af-c', affix.accentColor);
      const head = createEl(doc, 'div', 'iw-codex-affix-head');
      const nameWrap = createEl(doc, 'div', 'iw-codex-enemy-name-wrap');
      nameWrap.append(
        createEl(doc, 'span', 'iw-codex-enemy-name', affix.name),
        createEl(doc, 'span', 'iw-codex-affix-glyph', `头标「${affix.headGlyph}」`),
      );
      head.append(nameWrap, createEl(doc, 'span', 'iw-tip-pill', affix.shortBadge));
      card.append(
        head,
        createEl(doc, 'div', 'iw-codex-enemy-behavior', affix.effectSummary),
        createEl(doc, 'div', 'iw-codex-enemy-counter', `对策：${affix.counterplayTip}`),
      );
      affixGrid.appendChild(card);
    }

    this.bodyEl.append(
      toolbar,
      bossTitle,
      bossGrid,
      arenaTitle,
      arenaGrid,
      mechTitle,
      mechGrid,
      enemyHeader,
      enemyFilterBar,
      enemyGrid,
      affixHeader,
      affixGrid,
    );
  }

  private renderEnemyCards(gridEl: HTMLDivElement, entries: readonly EnemyCodexEntry[]): void {
    const doc = gridEl.ownerDocument;
    gridEl.replaceChildren();
    for (const enemy of entries) {
      const card = createEl(
        doc,
        'div',
        `iw-codex-enemy-card${enemy.isNewRoster ? ' is-new-roster' : ''}`,
      );
      card.dataset.enemyId = enemy.id;
      card.style.setProperty('--en-c', enemy.accentColor);

      const head = createEl(doc, 'div', 'iw-codex-enemy-head');
      const nameWrap = createEl(doc, 'div', 'iw-codex-enemy-name-wrap');
      nameWrap.appendChild(createEl(doc, 'span', 'iw-codex-enemy-name', enemy.name));
      if (enemy.isNewRoster) {
        nameWrap.appendChild(createEl(doc, 'span', 'iw-codex-enemy-new-badge', '✦ 新登场'));
      }
      const tags = createEl(doc, 'div', 'iw-tip-tags');
      tags.append(
        createEl(doc, 'span', 'iw-tip-pill', enemy.debutLabel),
        createEl(doc, 'span', 'iw-tip-pill', enemy.roleTag),
      );
      if (enemy.terrainTag) {
        tags.appendChild(createEl(doc, 'span', 'iw-tip-pill', enemy.terrainTag));
      }
      head.append(nameWrap, tags);

      const statBar = createEl(doc, 'div', 'iw-codex-enemy-stats');
      const addEnemyStat = (label: string, val: string, scaled = false) => {
        const item = createEl(doc, 'span');
        item.append(
          createEl(doc, 'span', undefined, `${label} `),
          createEl(doc, 'span', `iw-codex-enemy-stat-val${scaled ? ' is-scaled' : ''}`, val),
        );
        statBar.appendChild(item);
      };
      addEnemyStat('基血', String(enemy.baseHp));
      addEnemyStat('移速', String(enemy.scaledSpeed), enemy.speedScaled);
      addEnemyStat('触伤', String(enemy.baseContactDamage));
      addEnemyStat('掉墨', enemy.inkDropRangeLabel);
      if (enemy.knockbackResistPct >= 25) {
        addEnemyStat('抗击退', `${enemy.knockbackResistPct}%`);
      }

      card.append(
        head,
        statBar,
        createEl(doc, 'div', 'iw-codex-enemy-behavior', enemy.behaviorSummary),
        createEl(doc, 'div', 'iw-codex-enemy-counter', `对策：${enemy.counterplayTip}`),
      );
      gridEl.appendChild(card);
    }
  }

  private renderBossesAndArenasTabInPlace(): void {
    if (!this.bodyEl) return;
    const prevScrollTop = this.bodyEl.scrollTop ?? 0;
    this.bodyEl.replaceChildren();
    this.renderBossesAndArenasTab();
    this.bodyEl.scrollTop = prevScrollTop;
  }

  destroy(): void {
    if (this.keydownHandler && this.backdropEl?.ownerDocument.defaultView) {
      this.backdropEl.ownerDocument.defaultView.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.tabsEl = null;
    this.bodyEl = null;
    this.highlightedWickId = null;
    this.highlightedWeaponId = null;
    this.backNav = null;
    this.enemyRoleFilter = 'all';
    this.isOpenState = false;
  }
}
