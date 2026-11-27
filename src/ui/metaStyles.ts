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
  width: min(1200px, 96vw);
  height: min(740px, 92vh);
  display: flex;
  flex-direction: column;
  padding: 16px 20px;
  gap: 12px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-meta-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 10px;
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
  gap: 14px;
}
.iw-walker-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  overflow-y: auto;
  padding-right: 4px;
}
.iw-walker-card {
  position: relative;
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  padding: 11px 12px 11px 15px;
  border-radius: 8px;
  background: rgba(233, 225, 207, 0.05);
  border: 1.5px solid rgba(233, 225, 207, 0.2);
  color: ${UI_THEME.inkText};
  font-family: inherit;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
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
  font-size: 16px;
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
  gap: 3px;
  font-size: 11px;
  line-height: 1.38;
}
.iw-trait-pro {
  color: #C7ECF2;
}
.iw-trait-con {
  color: #C9B99F;
}
.iw-walker-lock-note {
  font-size: 11px;
  padding: 4px 7px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.85);
  border: 1px dashed rgba(242, 179, 91, 0.45);
  color: ${UI_THEME.lanternWarm};
}
.iw-walker-flavor {
  font-size: 10px;
  font-style: italic;
  color: #9C8F7C;
}

.iw-config-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 8px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.16);
  overflow-y: auto;
}
.iw-lamp-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
}
.iw-lamp-btn {
  cursor: pointer;
  padding: 6px 4px;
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
  gap: 5px;
  max-height: 185px;
  overflow-y: auto;
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.65);
  border: 1px solid rgba(233, 225, 207, 0.12);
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
.iw-seed-input {
  flex: 1;
  background: #1B1713;
  color: ${UI_THEME.xuanPaper};
  border: 1px solid rgba(233, 225, 207, 0.32);
  border-radius: 6px;
  padding: 7px 10px;
  font-family: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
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
  width: min(980px, 95vw);
  max-height: 92vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 18px 22px;
  gap: 14px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-result-banner {
  padding: 16px 20px;
  border-radius: 9px;
  background: linear-gradient(180deg, #F2EBDC 0%, ${UI_THEME.xuanPaper} 100%);
  color: ${UI_THEME.inkBlack};
  border: 2px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
}
.iw-result-banner.is-victory {
  box-shadow: 0 0 24px rgba(242, 179, 91, 0.38);
}
.iw-result-stamp {
  font-size: 26px;
  font-weight: 900;
  letter-spacing: 0.1em;
}
.iw-result-sub {
  font-size: 13px;
  color: #463C32;
}
.iw-result-meta-strip {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.iw-result-chip {
  padding: 2px 8px;
  border-radius: 4px;
  background: rgba(26, 23, 20, 0.12);
  color: ${UI_THEME.inkBlack};
}

.iw-metrics-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.iw-metric-card {
  padding: 10px 12px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}
.iw-metric-label {
  font-size: 11px;
  color: ${UI_THEME.inkMuted};
}
.iw-metric-value {
  font-size: 20px;
  font-weight: 900;
  color: ${UI_THEME.xuanPaper};
}
.iw-metric-note {
  font-size: 10px;
  color: #B9E5EC;
}
.iw-metric-note.is-warn {
  color: ${UI_THEME.lanternWarm};
}

.iw-unlock-banner {
  padding: 11px 14px;
  border-radius: 8px;
  background: rgba(242, 179, 91, 0.12);
  border: 1px solid ${UI_THEME.lanternWarm};
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.iw-unlock-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.iw-unlock-item {
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.8);
  border: 1px solid rgba(242, 179, 91, 0.35);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.iw-result-build-grid {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 10px;
}
.iw-result-actions {
  display: flex;
  justify-content: center;
  gap: 12px;
  padding-top: 4px;
}

/* --------------------- Accessibility & Audio Settings Modal --------------------- */
.iw-settings-shell {
  width: min(780px, 94vw);
  max-height: 90vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 16px 20px;
  gap: 14px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-settings-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.iw-settings-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.iw-setting-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-setting-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.iw-setting-range {
  width: 100%;
  accent-color: ${UI_THEME.lanternWarm};
  cursor: pointer;
}
.iw-setting-hint {
  font-size: 11px;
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
