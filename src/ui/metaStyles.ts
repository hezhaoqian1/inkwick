import { UI_THEME, injectInkwickStyles } from './styles';

export const META_STYLE_ELEMENT_ID = 'inkwick-meta-ui-styles';

/**
 * M2/M3 局外与全屏面板专属水墨样式表（独立于 styles.ts 避免干扰 M1 审校）：
 * - 严守 ART_UI_DIRECTION.md 色板：宣纸 #E9E1CF / 夜墨 #15120E / 墨黑 #1A1714 / 灯火暖光 #F2B35B
 * - 全部数字统一 tabular-nums
 * - 零「朱红描边 + 内发光」装饰
 */
const INKWICK_META_UI_CSS = `
/* --------------------- Shared Fullscreen Ink Backdrop --------------------- */
.iw-meta-backdrop {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 38%, rgba(36, 30, 24, 0.94) 0%, rgba(21, 18, 14, 0.98) 78%);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  pointer-events: auto;
  z-index: 50;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  color: ${UI_THEME.inkText};
}
.iw-meta-backdrop *, .iw-meta-backdrop *::before, .iw-meta-backdrop *::after {
  box-sizing: border-box;
}

/* --------------------- Walker Select Screen --------------------- */
.iw-walker-shell {
  width: min(1200px, 96%);
  height: min(740px, 98%);
  display: flex;
  flex-direction: column;
  padding: 10px 16px;
  gap: 8px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-walker-shell .iw-meta-header {
  padding-bottom: 6px;
}
.iw-walker-shell .iw-meta-title {
  font-size: 20px;
}
.iw-meta-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 8px;
}
.iw-meta-title {
  font-size: 21px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: ${UI_THEME.xuanPaper};
}
.iw-meta-subtitle {
  font-size: 12px;
  color: ${UI_THEME.inkMuted};
  margin-top: 2px;
}
.iw-mode-tabs {
  display: inline-flex;
  gap: 6px;
}

.iw-walker-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1.45fr 1fr;
  gap: 12px;
}
.iw-walker-grid-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 4px;
}
.iw-walker-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: max-content;
  align-content: start;
  gap: 9px 10px;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-width: thin;
  scrollbar-color: rgba(242, 179, 91, 0.48) rgba(21, 18, 14, 0.45);
}
.iw-walker-grid::-webkit-scrollbar,
.iw-config-panel::-webkit-scrollbar,
.iw-lamp-list::-webkit-scrollbar {
  width: 6px;
}
.iw-walker-grid::-webkit-scrollbar-track,
.iw-config-panel::-webkit-scrollbar-track,
.iw-lamp-list::-webkit-scrollbar-track {
  background: rgba(21, 18, 14, 0.45);
  border-radius: 999px;
}
.iw-walker-grid::-webkit-scrollbar-thumb,
.iw-config-panel::-webkit-scrollbar-thumb,
.iw-lamp-list::-webkit-scrollbar-thumb {
  background: rgba(242, 179, 91, 0.45);
  border-radius: 999px;
  border: 1px solid rgba(21, 18, 14, 0.65);
}
.iw-walker-grid::-webkit-scrollbar-thumb:hover,
.iw-config-panel::-webkit-scrollbar-thumb:hover,
.iw-lamp-list::-webkit-scrollbar-thumb:hover {
  background: rgba(242, 179, 91, 0.72);
}
.iw-walker-grid-scroll-hint {
  align-self: center;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 2px 12px;
  border-radius: 999px;
  border: 1px solid rgba(242, 179, 91, 0.5);
  background: rgba(242, 179, 91, 0.14);
  color: #F8DCA3;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-walker-grid-scroll-hint.is-visible {
  display: flex;
}
.iw-walker-grid-scroll-hint:hover {
  background: rgba(242, 179, 91, 0.24);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-walker-card {
  position: relative;
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  padding: 9px 12px 9px 14px;
  border-radius: 8px;
  background: rgba(233, 225, 207, 0.05);
  border: 1.5px solid rgba(233, 225, 207, 0.2);
  color: ${UI_THEME.inkText};
  font-family: inherit;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 5px;
  transition: transform 130ms ease, border-color 130ms ease, background 130ms ease;
}
.iw-walker-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 4px;
  background: var(--w-accent, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-walker-card:hover {
  background: rgba(233, 225, 207, 0.09);
  border-color: rgba(242, 179, 91, 0.55);
}
.iw-walker-card.is-selected {
  background: rgba(242, 179, 91, 0.12);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.45);
}
.iw-walker-card.is-locked {
  opacity: 0.62;
  background: rgba(21, 18, 14, 0.72);
}
.iw-walker-card.is-daily-featured {
  opacity: 1;
  background: rgba(242, 179, 91, 0.14);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.6);
}
.iw-walker-card.is-daily-inactive {
  opacity: 0.36;
  filter: saturate(0.45);
  background: rgba(21, 18, 14, 0.78);
  cursor: default;
}
.iw-walker-daily-note {
  font-size: 10.5px;
  line-height: 1.3;
  font-weight: 800;
  padding: 3.5px 7px;
  border-radius: 5px;
  background: rgba(242, 179, 91, 0.16);
  border: 1px solid rgba(242, 179, 91, 0.62);
  color: #FFF0C4;
}
.iw-walker-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-walker-name-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}
.iw-walker-name {
  font-size: 15.5px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
}
.iw-walker-role {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(233, 225, 207, 0.12);
  color: #E6DCC8;
}
.iw-walker-meta-pills {
  display: flex;
  gap: 5px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.iw-walker-traits {
  display: flex;
  flex-direction: column;
  gap: 2.5px;
  font-size: 11px;
  line-height: 1.34;
}
.iw-trait-pro {
  color: #C7ECF2;
}
.iw-trait-con {
  color: #C9B99F;
}
.iw-walker-lock-note {
  font-size: 10.5px;
  line-height: 1.3;
  padding: 3.5px 7px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.85);
  border: 1px dashed rgba(242, 179, 91, 0.45);
  color: ${UI_THEME.lanternWarm};
}
.iw-walker-flavor {
  font-size: 10px;
  line-height: 1.28;
  font-style: italic;
  color: #9C8F7C;
}

.iw-config-panel {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.16);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(242, 179, 91, 0.42) rgba(21, 18, 14, 0.4);
}
.iw-config-panel .iw-primary-cta {
  padding: 8px 14px;
  font-size: 13.5px;
  letter-spacing: 0.04em;
}
.iw-walker-shell .iw-walker-exclusive-box {
  margin-top: 4px;
  padding: 4px 6px;
  border-radius: 6px;
  background: rgba(46, 139, 122, 0.12);
  border: 1px solid rgba(82, 196, 168, 0.42);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-walker-shell .iw-walker-exclusive-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 800;
  color: #BCEEE1;
}
.iw-walker-shell .iw-walker-exclusive-sub {
  font-size: 9.5px;
  font-weight: 700;
  color: #8FC8BA;
}
.iw-walker-shell .iw-walker-exclusive-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.iw-walker-shell .iw-walker-exclusive-pill {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 4px 6px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.72);
  border: 1px solid rgba(233, 225, 207, 0.18);
  border-left: 2.5px solid var(--ew-accent, #2E8B7A);
  cursor: help;
}
.iw-walker-shell .iw-walker-exclusive-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
}
.iw-walker-shell .iw-walker-exclusive-name {
  font-size: 11px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-walker-shell .iw-walker-exclusive-rarity {
  flex-shrink: 0;
  font-size: 9px;
  font-weight: 800;
  color: var(--ew-accent, #BFA272);
}
.iw-walker-shell .iw-walker-exclusive-effect {
  font-size: 9.5px;
  line-height: 1.25;
  color: #C4B8A2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-walker-shell .iw-deck-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.iw-walker-shell .iw-deck-card {
  position: relative;
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  padding: 4px 7px 4px 10px;
  border-radius: 7px;
  background: rgba(21, 18, 14, 0.72);
  border: 1.5px solid rgba(233, 225, 207, 0.22);
  color: ${UI_THEME.inkText};
  font-family: inherit;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 1px;
  transition: border-color 130ms ease, background 130ms ease;
}
.iw-walker-shell .iw-deck-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--deck-accent, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-walker-shell .iw-deck-card:hover:not(:disabled) {
  background: rgba(233, 225, 207, 0.09);
  border-color: rgba(242, 179, 91, 0.55);
}
.iw-walker-shell .iw-deck-card.is-selected {
  background: rgba(242, 179, 91, 0.13);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.45);
}
.iw-walker-shell .iw-deck-card.is-locked {
  opacity: 0.6;
  cursor: not-allowed;
}
.iw-walker-shell .iw-deck-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.iw-walker-shell .iw-deck-card-name {
  font-size: 13px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
}
.iw-walker-shell .iw-deck-card-tag {
  font-size: 9.5px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(233, 225, 207, 0.12);
  color: #E6DCC8;
  white-space: nowrap;
}
.iw-walker-shell .iw-deck-card-meta {
  font-size: 10.5px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  font-variant-numeric: tabular-nums;
}
.iw-walker-shell .iw-deck-card-lines {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 10px;
  line-height: 1.3;
}
.iw-walker-shell .iw-deck-lock-note {
  padding: 3px 5px;
  border-radius: 4px;
  background: rgba(21, 18, 14, 0.85);
  border: 1px dashed rgba(242, 179, 91, 0.45);
  color: ${UI_THEME.lanternWarm};
  line-height: 1.3;
}
/* 多斗场地图紧凑单行选图胶囊（严守 .iw-walker-shell 作用域与 720p 右栏高度预算） */
.iw-walker-shell .iw-map-row {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: stretch;
  gap: 6px;
}
.iw-walker-shell .iw-map-row-label {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 7px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.06);
  border: 1px solid rgba(233, 225, 207, 0.14);
  font-size: 11px;
  font-weight: 800;
  color: ${UI_THEME.inkMuted};
  white-space: nowrap;
}
.iw-walker-shell .iw-map-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.iw-walker-shell .iw-map-pill {
  position: relative;
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  padding: 4px 5px 4px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.72);
  border: 1.5px solid rgba(233, 225, 207, 0.22);
  color: ${UI_THEME.inkText};
  font-family: inherit;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  transition: border-color 130ms ease, background 130ms ease;
}
.iw-walker-shell .iw-map-pill::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: var(--map-accent, ${UI_THEME.lanternWarm});
  opacity: 0.55;
  pointer-events: none;
}
.iw-walker-shell .iw-map-pill:hover {
  background: rgba(233, 225, 207, 0.09);
  border-color: rgba(242, 179, 91, 0.52);
}
.iw-walker-shell .iw-map-pill.is-selected {
  background: rgba(242, 179, 91, 0.13);
  border-color: var(--map-accent, ${UI_THEME.lanternWarm});
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.35);
}
.iw-walker-shell .iw-map-pill.is-selected[data-map-id="winding_pavilion"] {
  background: rgba(46, 139, 122, 0.18);
  box-shadow: 0 0 0 1px rgba(82, 196, 168, 0.42);
}
.iw-walker-shell .iw-map-pill.is-selected[data-map-id="bamboo_grove"] {
  background: rgba(46, 118, 148, 0.2);
  box-shadow: 0 0 0 1px rgba(99, 184, 214, 0.45);
}
.iw-walker-shell .iw-map-pill.is-selected::before {
  opacity: 1;
}
.iw-walker-shell .iw-map-pill-head {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.iw-walker-shell .iw-map-pill-name {
  font-size: 11.5px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-walker-shell .iw-map-pill-cue {
  font-size: 9px;
  line-height: 1.25;
  color: ${UI_THEME.inkMuted};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-walker-shell .iw-map-pill.is-selected[data-map-id="winding_pavilion"] .iw-map-pill-cue {
  color: #BCEEE1;
}
.iw-walker-shell .iw-map-pill.is-selected[data-map-id="bamboo_grove"] .iw-map-pill-cue {
  color: #CBEAF6;
}
.iw-walker-shell .iw-map-pill.is-selected[data-map-id="courtyard"] .iw-map-pill-cue {
  color: #F3D9A6;
}
.iw-lamp-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
}
.iw-lamp-btn {
  cursor: pointer;
  padding: 4px 4px;
  border-radius: 5px;
  border: 1px solid rgba(233, 225, 207, 0.22);
  background: rgba(21, 18, 14, 0.8);
  color: ${UI_THEME.xuanPaper};
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.iw-lamp-btn.is-active {
  background: ${UI_THEME.lanternWarm};
  color: ${UI_THEME.inkBlack};
  border-color: ${UI_THEME.inkBlack};
}
.iw-lamp-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.iw-lamp-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 62px;
  max-height: 160px;
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.65);
  border: 1px solid rgba(233, 225, 207, 0.12);
  scrollbar-width: thin;
  scrollbar-color: rgba(242, 179, 91, 0.42) rgba(21, 18, 14, 0.4);
}
.iw-lamp-item {
  font-size: 11px;
  line-height: 1.4;
  color: #DFD5C2;
}
.iw-lamp-item strong {
  color: ${UI_THEME.lanternWarm};
}

.iw-seed-box {
  display: flex;
  gap: 6px;
  align-items: center;
}
.iw-walker-shell .iw-seed-label {
  flex-shrink: 0;
  padding: 4px 7px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.06);
  border: 1px solid rgba(233, 225, 207, 0.14);
  font-size: 11px;
  font-weight: 800;
  color: ${UI_THEME.inkMuted};
  white-space: nowrap;
}
.iw-seed-input {
  flex: 1;
  min-width: 0;
  background: #1B1713;
  color: ${UI_THEME.xuanPaper};
  border: 1px solid rgba(233, 225, 207, 0.32);
  border-radius: 6px;
  padding: 4.5px 9px;
  font-family: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-seed-paste-btn {
  flex-shrink: 0;
  white-space: nowrap;
}
.iw-seed-feedback {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 5px;
  font-size: 11px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  border: 1px solid rgba(114, 198, 190, 0.45);
  background: rgba(46, 138, 132, 0.16);
  color: #A8E5DA;
}
.iw-seed-feedback.is-partial,
.iw-seed-feedback.is-hint {
  border-color: rgba(242, 179, 91, 0.48);
  background: rgba(242, 179, 91, 0.12);
  color: #F6D89C;
}
.iw-seed-feedback-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.iw-seed-feedback-dismiss {
  flex-shrink: 0;
  cursor: pointer;
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.72;
  font-family: inherit;
  font-size: 13px;
  line-height: 1;
  padding: 0 2px;
}
.iw-seed-feedback-dismiss:hover {
  opacity: 1;
}
.iw-daily-seed-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-daily-seed-btn {
  cursor: pointer;
  padding: 1.5px 7px;
  border-radius: 4px;
  border: 1px dashed rgba(242, 179, 91, 0.52);
  background: rgba(242, 179, 91, 0.1);
  color: #FCE0A2;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.iw-daily-seed-btn:hover {
  background: rgba(242, 179, 91, 0.2);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-daily-seed-btn.is-copied {
  border-style: solid;
  border-color: rgba(114, 198, 190, 0.72);
  background: rgba(46, 138, 132, 0.22);
  color: #9EE2D6;
}

.iw-daily-card {
  padding: 12px;
  border-radius: 8px;
  background: linear-gradient(180deg, rgba(242, 179, 91, 0.12), rgba(21, 18, 14, 0.85));
  border: 1px solid rgba(242, 179, 91, 0.5);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}

.iw-primary-cta {
  cursor: pointer;
  padding: 11px 20px;
  border-radius: 8px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CB7A, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.08em;
  transition: transform 120ms ease, filter 120ms ease;
}
.iw-primary-cta:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.iw-primary-cta:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

/* --------------------- Run Result Scroll Screen --------------------- */
.iw-result-shell {
  width: min(1020px, 96%);
  max-height: 95%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
  gap: 8px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-result-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 2px;
}
.iw-result-banner {
  flex-shrink: 0;
  padding: 9px 16px;
  border-radius: 8px;
  background: linear-gradient(180deg, #F2EBDC 0%, ${UI_THEME.xuanPaper} 100%);
  color: ${UI_THEME.inkBlack};
  border: 2px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  text-align: center;
}
.iw-result-banner.is-victory {
  box-shadow: 0 0 24px rgba(242, 179, 91, 0.38);
}
.iw-result-stamp {
  font-size: 22px;
  font-weight: 900;
  letter-spacing: 0.1em;
  line-height: 1.18;
}
.iw-result-sub {
  font-size: 12px;
  color: #463C32;
}
.iw-result-meta-strip {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.iw-result-chip {
  padding: 1.5px 7px;
  border-radius: 4px;
  background: rgba(26, 23, 20, 0.12);
  color: ${UI_THEME.inkBlack};
}
.iw-result-chip.iw-result-seed-btn {
  cursor: pointer;
  font-family: inherit;
  font-size: inherit;
  font-weight: 700;
  border: 1px dashed rgba(26, 23, 20, 0.36);
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.iw-result-chip.iw-result-seed-btn:hover {
  background: rgba(26, 23, 20, 0.2);
  border-color: rgba(26, 23, 20, 0.65);
}
.iw-result-chip.iw-result-seed-btn.is-copied {
  background: rgba(46, 138, 132, 0.18);
  border-style: solid;
  border-color: rgba(28, 94, 89, 0.58);
  color: #165954;
}
.iw-result-shell .iw-result-chip.is-map-featured {
  background: rgba(35, 73, 66, 0.14);
  border: 1px solid rgba(35, 73, 66, 0.38);
  color: #183A34;
}
.iw-result-shell .iw-result-chip.is-map-featured[data-map-id="bamboo_grove"] {
  background: rgba(34, 82, 104, 0.15);
  border: 1px solid rgba(34, 82, 104, 0.4);
  color: #16394A;
}

.iw-metrics-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.iw-metric-card {
  padding: 7px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 1.5px;
  font-variant-numeric: tabular-nums;
}
.iw-metric-label {
  font-size: 10.5px;
  color: ${UI_THEME.inkMuted};
}
.iw-metric-value {
  font-size: 17px;
  font-weight: 900;
  line-height: 1.2;
  color: ${UI_THEME.xuanPaper};
}
.iw-metric-note {
  font-size: 10px;
  color: #B9E5EC;
}
.iw-metric-note.is-warn {
  color: ${UI_THEME.lanternWarm};
}

/* 结算页复盘诊断条（严守 .iw-result-shell 作用域与 §7 禁红橙边） */
.iw-result-shell .iw-result-diagnosis {
  padding: 7px 10px;
  border-radius: 7px;
  background: rgba(61, 102, 96, 0.18);
  border: 1px solid rgba(114, 175, 165, 0.45);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.iw-result-shell .iw-result-diagnosis.is-victory {
  background: rgba(242, 179, 91, 0.12);
  border-color: rgba(242, 179, 91, 0.48);
}
.iw-result-shell .iw-result-diag-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.iw-result-shell .iw-result-diag-item {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  font-size: 11px;
  line-height: 1.38;
}
.iw-result-shell .iw-result-diag-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  background: #234942;
  border: 1px solid rgba(140, 200, 190, 0.5);
  color: #E4F8F4;
  font-size: 10px;
  font-weight: 900;
  white-space: nowrap;
}
.iw-result-shell .iw-result-diagnosis.is-victory .iw-result-diag-badge {
  background: ${UI_THEME.lanternWarm};
  border-color: ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
}
.iw-result-shell .iw-result-diag-text {
  color: #EAE4D7;
  font-weight: 600;
}

.iw-unlock-banner {
  padding: 7px 11px;
  border-radius: 7px;
  background: rgba(242, 179, 91, 0.12);
  border: 1px solid ${UI_THEME.lanternWarm};
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.iw-unlock-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-unlock-toggle-btn {
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.iw-unlock-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.iw-unlock-list.is-compact {
  gap: 4px 6px;
}
.iw-unlock-list.is-compact .iw-unlock-item {
  padding: 4px 7px;
}
.iw-result-scroll-hint {
  align-self: center;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 2px 12px;
  margin-top: -2px;
  border-radius: 999px;
  border: 1px solid rgba(242, 179, 91, 0.5);
  background: rgba(242, 179, 91, 0.14);
  color: #F8DCA3;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  flex-shrink: 0;
}
.iw-result-scroll-hint:hover {
  background: rgba(242, 179, 91, 0.24);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-unlock-item {
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.8);
  border: 1px solid rgba(242, 179, 91, 0.35);
  font-size: 11.5px;
  display: flex;
  flex-direction: column;
  gap: 1.5px;
}

.iw-next-goals-card {
  padding: 7px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.06);
  border: 1px solid rgba(242, 179, 91, 0.38);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.iw-next-goals-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-next-goals-codex-btn {
  padding: 2px 8px;
  font-size: 11px;
}
.iw-next-goals-grid {
  display: grid;
  gap: 7px;
}
.iw-next-goals-grid.is-cols-1 {
  grid-template-columns: 1fr;
}
.iw-next-goals-grid.is-cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.iw-next-goals-grid.is-cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.iw-next-goal-item {
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.78);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-next-goal-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
}
.iw-next-goal-title {
  font-size: 12px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-next-goal-cross-tag {
  flex-shrink: 0;
  font-size: 9.5px;
  font-weight: 800;
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(110, 198, 214, 0.18);
  border: 1px solid rgba(110, 198, 214, 0.55);
  color: #C7EFF5;
}
.iw-next-goal-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.iw-next-goal-ach {
  color: ${UI_THEME.inkMuted};
}
.iw-next-goal-progress {
  color: ${UI_THEME.lanternWarm};
  font-weight: 800;
}
.iw-next-goal-bar {
  height: 4px;
  border-radius: 999px;
  background: rgba(233, 225, 207, 0.14);
  overflow: hidden;
}
.iw-next-goal-bar-fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: linear-gradient(90deg, #D9A72B, ${UI_THEME.lanternWarm});
}
.iw-next-goal-hint {
  font-size: 10px;
  line-height: 1.25;
  color: #CFC6B4;
}

.iw-result-build-grid {
  display: grid;
  grid-template-columns: 1.22fr 1fr;
  gap: 8px;
}
.iw-result-wick-notes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px 10px;
  font-size: 10.5px;
  line-height: 1.28;
}
.iw-result-wick-note-row {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-result-wick-note-row > span:last-child {
  color: ${UI_THEME.inkMuted};
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-result-shell .iw-wick-zone,
.iw-result-shell .iw-wick-row {
  width: 100%;
}
.iw-result-shell .iw-wick-bar {
  width: 100%;
  max-width: 100%;
  padding: 5px 6px;
  gap: 3px;
  justify-content: space-between;
}
.iw-result-shell .iw-wick-arrow {
  font-size: 11px;
  padding: 0;
  flex-shrink: 0;
}
.iw-result-shell .iw-wick-slot {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
  max-width: none;
  height: 60px;
  padding: 12px 3px 4px;
  gap: 2px;
}
.iw-result-shell .iw-wick-order-num {
  top: 3px;
  left: 4px;
  font-size: 8.5px;
  line-height: 1;
}
.iw-result-shell .iw-wick-name {
  font-size: 10.5px;
  letter-spacing: -0.02em;
}
.iw-result-shell .iw-wick-slot > span:not(.iw-wick-sect-dot):not(.iw-wick-dual-badge) svg {
  width: 19px;
  height: 19px;
}
.iw-result-shell .iw-wick-tooltip {
  top: auto;
  bottom: calc(100% + 8px);
}
.iw-result-shell .iw-wick-slot:first-child .iw-wick-tooltip {
  left: 0;
  transform: none;
}
.iw-result-shell .iw-wick-slot:last-child .iw-wick-tooltip {
  left: auto;
  right: 0;
  transform: none;
}
.iw-result-share-fallback {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 10px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.9);
  border: 1px solid rgba(233, 225, 207, 0.24);
}
.iw-result-share-fallback-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: ${UI_THEME.lanternWarm};
  font-weight: 700;
}
.iw-result-share-close {
  padding: 2px 8px;
  font-size: 11px;
}
.iw-result-share-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  padding: 6px 8px;
  border-radius: 4px;
  background: #14110E;
  color: ${UI_THEME.xuanPaper};
  border: 1px solid rgba(233, 225, 207, 0.22);
  font-family: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}
.iw-result-share-textarea:focus {
  outline: none;
  border-color: ${UI_THEME.lanternWarm};
}
.iw-result-actions {
  flex-shrink: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 4px;
  border-top: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-result-actions .iw-primary-cta {
  padding: 8px 20px;
  font-size: 14px;
}
.iw-result-copy-btn {
  padding: 7px 14px;
  font-size: 13px;
}
.iw-result-copy-btn.is-copied {
  color: #9EE2D6;
  border-color: rgba(114, 198, 190, 0.72);
  background: rgba(46, 138, 132, 0.22);
}

/* --------------------- Accessibility & Audio Settings Modal --------------------- */
.iw-settings-shell {
  width: min(830px, 95%);
  max-height: 95%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 12px 18px;
  gap: 9px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-settings-grid {
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  gap: 14px;
}
.iw-settings-col {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.iw-setting-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.14);
  transition: opacity 140ms ease, border-color 140ms ease;
}
.iw-setting-row.is-overridden {
  opacity: 0.6;
  border-style: dashed;
}
.iw-setting-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.iw-quality-segmented {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.iw-quality-seg-btn {
  min-width: 40px;
  padding: 3px 10px;
  border-radius: 5px;
  border: 1px solid rgba(233, 225, 207, 0.28);
  background: rgba(233, 225, 207, 0.08);
  color: ${UI_THEME.xuanPaper};
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.iw-quality-seg-btn:hover {
  border-color: rgba(242, 179, 91, 0.65);
  background: rgba(242, 179, 91, 0.16);
}
.iw-quality-seg-btn.is-active {
  background: ${UI_THEME.lanternWarm};
  border-color: ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
}
.iw-setting-range {
  width: 100%;
  accent-color: ${UI_THEME.lanternWarm};
  cursor: pointer;
}
.iw-setting-hint {
  font-size: 11px;
  line-height: 1.3;
  color: ${UI_THEME.inkMuted};
}
.iw-keybind-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.iw-keybind-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 9px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.12);
  font-size: 12px;
}
.iw-kbd {
  padding: 2px 7px;
  border-radius: 4px;
  background: ${UI_THEME.xuanPaper};
  color: ${UI_THEME.inkBlack};
  border: 1px solid ${UI_THEME.inkBlack};
  font-size: 11px;
  font-weight: 900;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.iw-element-legend {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.iw-legend-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.07);
  border: 1px solid rgba(233, 225, 207, 0.18);
  font-size: 11px;
}
`;

export function injectMetaUiStyles(doc: Document = document): void {
  injectInkwickStyles(doc);
  if (doc.getElementById(META_STYLE_ELEMENT_ID)) {
    return;
  }
  const style = doc.createElement('style');
  style.id = META_STYLE_ELEMENT_ID;
  style.textContent = INKWICK_META_UI_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}
