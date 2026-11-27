import { INK_PALETTE } from '../data';
import type { ElementType, SectType } from '../sim/contracts';
import type { ActiveWaxSeal, WickCategory } from '../sim/cards/types';

export const UI_STYLE_ELEMENT_ID = 'inkwick-ui-styles';

/**
 * 水墨夜市 UI 视觉设计令牌（严格遵循 ART_UI_DIRECTION.md v1）：
 * - 宣纸 #E9E1CF、夜墨 #15120E、墨黑 #1A1714、灯火暖光 #F2B35B
 * - 元素色：烬 #C8412D、霜 #3E7C8C、雷 #D9A72B、影 #6B4A8A
 * - 严禁在任何 UI 装饰中使用「朱红描边 + 内发光」（留给敌方弹幕预警）
 */
export const UI_THEME = {
  xuanPaper: INK_PALETTE.xuanPaper,
  xuanPaperLight: '#F3ECE0',
  xuanPaperDeep: '#DDD2BC',
  nightInk: INK_PALETTE.nightInk,
  inkBlack: INK_PALETTE.inkBlack,
  inkSurface: 'rgba(21, 18, 14, 0.88)',
  inkSurfaceStrong: 'rgba(21, 18, 14, 0.96)',
  lanternWarm: INK_PALETTE.lanternWarm,
  inkText: '#F2EBD9',
  inkMuted: '#B8AC97',
  inkDarkText: INK_PALETTE.inkBlack,
  borderSubtle: 'rgba(233, 225, 207, 0.22)',
  borderStrong: 'rgba(233, 225, 207, 0.48)',
  miscColor: INK_PALETTE.miscInk,
  elements: INK_PALETTE.elements,
} as const;

export function getSectColor(sect: SectType): string {
  if (sect === 'misc') return UI_THEME.miscColor;
  return UI_THEME.elements[sect];
}

/** 程序化四元素无障碍图形符号 SVG：烬(火苗) / 霜(雪花) / 雷(闪电) / 影(弯月) */
export function renderElementSvg(element: ElementType, size = 18): string {
  const color = UI_THEME.elements[element];
  switch (element) {
    case 'ember':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12.3 2.4C14.7 6.2 18.4 8.5 18.4 13.4C18.4 17.3 15.6 20.5 12 20.5C8.4 20.5 5.6 17.4 5.6 13.6C5.6 10.6 7.4 8.2 9.1 6.4C9.2 8.7 10.2 9.7 10.8 10.1C10.5 7.2 11.1 4.5 12.3 2.4Z" fill="${color}" stroke="#1A1714" stroke-width="1.25" stroke-linejoin="round"/>
        <path d="M12 12.2C13.3 13.8 14.3 15.2 14.3 16.8C14.3 18.2 13.3 19.2 12 19.2C10.7 19.2 9.7 18.2 9.7 16.8C9.7 15.2 10.7 13.8 12 12.2Z" fill="#F3ECE0" opacity="0.9"/>
      </svg>`;
    case 'frost':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 2.5V21.5M3.8 7.2L20.2 16.8M20.2 7.2L3.8 16.8" stroke="${color}" stroke-width="2.1" stroke-linecap="round"/>
        <path d="M9.6 4.8L12 7.1L14.4 4.8M9.6 19.2L12 16.9L14.4 19.2M5.2 10.5L7.9 9.6L7.3 6.7M18.8 13.5L16.1 14.4L16.7 17.3" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="12" cy="12" r="2.6" fill="#E9F5F7" stroke="${color}" stroke-width="1.6"/>
      </svg>`;
    case 'thunder':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M13.8 2.2L5.6 13.2H11.5L9.9 21.8L18.6 10.4H12.7L13.8 2.2Z" fill="${color}" stroke="#1A1714" stroke-width="1.2" stroke-linejoin="round"/>
      </svg>`;
    case 'shadow':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M16.8 4.4C14.4 3.5 11.4 3.9 9.1 5.8C5.6 8.6 5.2 13.8 8.2 17.2C10.8 20.1 15.1 20.7 18.4 18.8C15.1 19 12.1 17 11.2 13.9C10.2 10.4 12.2 6.5 16.8 4.4Z" fill="${color}" stroke="#1A1714" stroke-width="1.2" stroke-linejoin="round"/>
        <circle cx="16.4" cy="9.4" r="1.7" fill="#E9E1CF"/>
      </svg>`;
  }
}

/** 门派徽章 SVG（杂家用墨印方章） */
export function renderSectSvg(sect: SectType, size = 14): string {
  if (sect !== 'misc') {
    return renderElementSvg(sect, size);
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="4" y="4" width="16" height="16" rx="3" fill="${UI_THEME.miscColor}" stroke="#1A1714" stroke-width="1.5"/>
    <circle cx="12" cy="12" r="3.6" fill="#E9E1CF"/>
  </svg>`;
}

/** 「并蒂」双门派双色并蒂莲徽 SVG */
export function renderDualLotusSvg(primary: SectType, secondary: SectType, size = 18): string {
  const c1 = getSectColor(primary);
  const c2 = getSectColor(secondary);
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 19C7.4 18.5 3.6 15.1 3.5 10.2C6.4 10.4 9.5 12 11.6 15.1C11.9 12.1 10.7 7.9 8.2 5.2C10.5 5.4 12 7.5 12 10.4V19Z" fill="${c1}" stroke="#1A1714" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M12 19C16.6 18.5 20.4 15.1 20.5 10.2C17.6 10.4 14.5 12 12.4 15.1C12.1 12.1 13.3 7.9 15.8 5.2C13.5 5.4 12 7.5 12 10.4V19Z" fill="${c2}" stroke="#1A1714" stroke-width="1.1" stroke-linejoin="round"/>
    <circle cx="12" cy="18.6" r="1.6" fill="${UI_THEME.lanternWarm}"/>
  </svg>`;
}

/** 蜡封角标 SVG */
export function renderSealSvg(seal: ActiveWaxSeal, size = 14): string {
  switch (seal) {
    case 'gold_wax':
      return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="8" fill="${UI_THEME.elements.thunder}" stroke="#3E2B07" stroke-width="1.4"/>
        <circle cx="10" cy="10" r="4.5" stroke="#F6E9C8" stroke-width="1.2"/>
      </svg>`;
    case 'cinnabar':
      return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="2.5" y="2.5" width="15" height="15" rx="2.5" fill="${UI_THEME.elements.ember}" stroke="#44130C" stroke-width="1.4"/>
        <path d="M6.5 6.5H13.5M10 6.5V14M7 10.5H13" stroke="#F6EDE1" stroke-width="1.4" stroke-linecap="round"/>
      </svg>`;
    case 'glaze':
      return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <polygon points="10,1.8 18,10 10,18.2 2,10" fill="${UI_THEME.elements.frost}" stroke="#102C33" stroke-width="1.4"/>
        <polygon points="10,5.2 14.2,10 10,14.8 5.8,10" fill="#DDF3F7" opacity="0.78"/>
      </svg>`;
    case 'ink_seal':
      return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="M10 2.5C13.6 2.8 17.2 5.4 17.4 9.5C17.6 13.7 14.8 17.4 10.2 17.5C6.1 17.6 2.7 14.7 2.6 10.5C2.5 6.4 5.9 2.2 10 2.5Z" fill="#231E26" stroke="#C5B2DA" stroke-width="1.4"/>
        <circle cx="8" cy="8.2" r="1.4" fill="#E9E1CF"/>
        <circle cx="12.6" cy="11.8" r="2" fill="${UI_THEME.elements.shadow}"/>
      </svg>`;
  }
}

/** 灯芯类别程序化纸灯/墨器 SVG */
export function renderWickGlyphSvg(
  category: WickCategory,
  color: string,
  secondaryColor?: string,
  size = 24,
): string {
  const accent = secondaryColor ?? UI_THEME.xuanPaper;
  switch (category) {
    case 'chips':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <polygon points="14,3 24,9 24,19 14,25 4,19 4,9" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="1.8"/>
        <circle cx="14" cy="14" r="4.5" fill="${color}" stroke="${accent}" stroke-width="1.3"/>
      </svg>`;
    case 'add_mult':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <circle cx="14" cy="14" r="10" fill="${color}" fill-opacity="0.2" stroke="${color}" stroke-width="1.8"/>
        <path d="M14 8V20M8 14H20" stroke="${accent}" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
    case 'mul_mult':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <rect x="5" y="5" width="18" height="18" rx="4" transform="rotate(45 14 14)" fill="${color}" fill-opacity="0.24" stroke="${color}" stroke-width="1.8"/>
        <path d="M10 10L18 18M18 10L10 18" stroke="${accent}" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
    case 'scaling':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <path d="M5 20L11 14L15 17L23 8" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M18 8H23V13" stroke="${accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="11" cy="14" r="2" fill="${accent}"/>
      </svg>`;
    case 'economy':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <circle cx="14" cy="14" r="9.5" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="1.8"/>
        <rect x="10.5" y="10.5" width="7" height="7" rx="1" stroke="${accent}" stroke-width="1.8"/>
      </svg>`;
    case 'rule_changer':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <path d="M6 10C9 5.5 19 5.5 22 10C19 14.5 9 14.5 6 10Z" fill="${color}" fill-opacity="0.26" stroke="${color}" stroke-width="1.7"/>
        <path d="M6 18C9 13.5 19 13.5 22 18C19 22.5 9 22.5 6 18Z" stroke="${accent}" stroke-width="1.7"/>
      </svg>`;
    case 'conditional':
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <path d="M14 3.5C18.5 7 21 11 21 15.2C21 19.8 17.9 23.5 14 23.5C10.1 23.5 7 19.8 7 15.2C7 11 9.5 7 14 3.5Z" fill="${color}" fill-opacity="0.24" stroke="${color}" stroke-width="1.8"/>
        <circle cx="14" cy="15.2" r="3.4" fill="${accent}"/>
      </svg>`;
  }
}

/** 纸灯充能点 SVG（用于左上冲刺充能显示） */
export function renderLanternSvg(active: boolean, size = 18): string {
  const body = active ? UI_THEME.lanternWarm : '#36302A';
  const glow = active ? '#FFF5D6' : '#6A6158';
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M7.5 3H12.5M7.5 17H12.5" stroke="#D7CCB8" stroke-width="1.6" stroke-linecap="round"/>
    <rect x="5" y="4.5" width="10" height="11" rx="4.5" fill="${body}" stroke="#E9E1CF" stroke-width="1.1"/>
    <ellipse cx="10" cy="10" rx="2.4" ry="3.5" fill="${glow}" opacity="${active ? '0.94' : '0.32'}"/>
  </svg>`;
}

/** 墨滴货币 SVG（小而亮的黑色水滴带暖光高光） */
export function renderInkDropSvg(size = 16): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M10 2.2C10 2.2 15.8 8.7 15.8 12.6C15.8 15.8 13.2 18.2 10 18.2C6.8 18.2 4.2 15.8 4.2 12.6C4.2 8.7 10 2.2 10 2.2Z" fill="${UI_THEME.inkBlack}" stroke="${UI_THEME.xuanPaper}" stroke-width="1.4"/>
    <path d="M7.8 12.8C7.8 14.2 8.8 15.3 10.2 15.4" stroke="${UI_THEME.lanternWarm}" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`;
}

/** 宣纸细微纤维噪声 SVG Data URI（纯程序化内联） */
const XUAN_PAPER_GRAIN_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='0.065'/%3E%3C/svg%3E";

const INKWICK_UI_CSS = `
/* =========================================================================
   《墨烛牌局》Inkwick — 宣纸水墨夜市 UI 样式表（严守 ART_UI_DIRECTION.md v1）
   * 所有数字统一 tabular-nums
   * 严禁任何装饰使用「朱红描边 + 内发光」（留给敌方弹幕预警）
   ========================================================================= */
.iw-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  color: ${UI_THEME.inkText};
  box-sizing: border-box;
}
.iw-layer *, .iw-layer *::before, .iw-layer *::after {
  box-sizing: border-box;
}

.iw-num {
  font-variant-numeric: tabular-nums;
}

.iw-panel {
  pointer-events: auto;
  background: ${UI_THEME.inkSurface};
  background-image: url("${XUAN_PAPER_GRAIN_URI}");
  border: 1px solid ${UI_THEME.borderSubtle};
  border-radius: 8px;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(233, 225, 207, 0.08);
  backdrop-filter: blur(4px);
}

/* --------------------- HUD Top-Left (生命条 + 冲刺次数) --------------------- */
.iw-hud-tl {
  position: absolute;
  top: 12px;
  left: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 204px;
  padding: 10px 12px;
}

.iw-hp-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.iw-hp-bar {
  position: relative;
  flex: 1;
  height: 16px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.1);
  border: 1px solid rgba(233, 225, 207, 0.28);
  overflow: hidden;
}
.iw-hp-fill {
  height: 100%;
  background: linear-gradient(90deg, #8F3224, ${UI_THEME.elements.ember});
  transition: width 140ms ease-out;
}
.iw-hp-fill.is-low {
  background: linear-gradient(90deg, #A33322, #D95338);
}
.iw-hp-text {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  color: #F7F1E4;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.92);
  font-variant-numeric: tabular-nums;
}
.iw-armor-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(233, 225, 207, 0.15);
  border: 1px solid rgba(233, 225, 207, 0.34);
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-armor-badge.is-negative {
  background: rgba(21, 18, 14, 0.72);
  border-color: rgba(242, 179, 91, 0.52);
  color: ${UI_THEME.lanternWarm};
}

.iw-dash-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: ${UI_THEME.inkMuted};
}
.iw-dash-pips {
  display: flex;
  align-items: center;
  gap: 6px;
}
.iw-dash-pip {
  position: relative;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgba(233, 225, 207, 0.05);
}
.iw-dash-pip.is-ready {
  filter: drop-shadow(0 0 6px rgba(242, 179, 91, 0.72));
}
.iw-dash-refill-bar {
  position: absolute;
  bottom: -2px;
  left: 2px;
  right: 2px;
  height: 2px;
  background: rgba(233, 225, 207, 0.15);
  border-radius: 1px;
  overflow: hidden;
}
.iw-dash-refill-fill {
  height: 100%;
  background: ${UI_THEME.lanternWarm};
}

/* --------------------- HUD Top-Right (第几夜/20、倒计时、墨滴) --------------------- */
.iw-hud-tr {
  position: absolute;
  top: 12px;
  right: 14px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
  padding: 10px 12px;
  min-width: 214px;
}

.iw-hud-night-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.iw-night-title {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.05em;
  display: flex;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.iw-boss-tag {
  font-size: 10px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(242, 179, 91, 0.2);
  border: 1px solid ${UI_THEME.lanternWarm};
  color: #FFE7B8;
  letter-spacing: 0.04em;
}
.iw-night-timer {
  font-variant-numeric: tabular-nums;
  font-size: 16px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-night-timer.is-urgent {
  color: ${UI_THEME.lanternWarm};
  animation: iw-urgent-pulse 0.65s ease-in-out infinite alternate;
}

.iw-econ-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-ink-balance {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 16px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
}
.iw-interest-pill {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(242, 179, 91, 0.14);
  border: 1px solid rgba(242, 179, 91, 0.42);
  color: #F8DCA3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-interest-pill.is-max {
  background: rgba(242, 179, 91, 0.28);
  border-color: ${UI_THEME.lanternWarm};
  color: #FFF4D2;
}

.iw-tr-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: ${UI_THEME.inkMuted};
}
.iw-walker-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 4px;
  font-weight: 700;
  color: ${UI_THEME.xuanPaper};
  background: rgba(233, 225, 207, 0.08);
  border-left: 3px solid var(--walker-accent, ${UI_THEME.lanternWarm});
}

.iw-btn-ghost {
  pointer-events: auto;
  cursor: pointer;
  border: 1px solid ${UI_THEME.borderSubtle};
  background: rgba(233, 225, 207, 0.08);
  color: ${UI_THEME.inkText};
  font-family: inherit;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 5px;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-btn-ghost:hover {
  background: rgba(233, 225, 207, 0.16);
  border-color: ${UI_THEME.borderStrong};
}
.iw-btn-ghost.is-active {
  background: rgba(242, 179, 91, 0.24);
  border-color: ${UI_THEME.lanternWarm};
  color: #FFF4D6;
}
.iw-btn-ghost:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* --------------------- Build Quick-Peek Drawer --------------------- */
.iw-build-drawer {
  position: absolute;
  top: 120px;
  right: 14px;
  width: 300px;
  max-height: calc(100vh - 300px);
  overflow-y: auto;
  padding: 12px 14px;
  display: none;
  flex-direction: column;
  gap: 10px;
  z-index: 26;
}
.iw-build-drawer.is-open {
  display: flex;
  animation: iw-drawer-in 150ms ease-out;
}
.iw-drawer-section-title {
  font-size: 12px;
  font-weight: 700;
  color: ${UI_THEME.lanternWarm};
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 3px;
  margin-bottom: 5px;
  letter-spacing: 0.06em;
}
.iw-drawer-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.iw-drawer-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
}
.iw-drawer-row-muted {
  color: ${UI_THEME.inkMuted};
}

/* --------------------- Top-Center 5-Slot Wick Bar + Sect Counts --------------------- */
.iw-wick-zone {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  z-index: 15;
}
.iw-wick-zone.is-inline {
  position: relative;
  top: auto;
  left: auto;
  transform: none;
}

.iw-wick-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.iw-wick-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 10px;
}

.iw-wick-arrow {
  font-size: 13px;
  color: rgba(233, 225, 207, 0.5);
  font-weight: 700;
  padding: 0 1px;
  pointer-events: none;
}

.iw-wick-slot {
  position: relative;
  width: 78px;
  height: 70px;
  border-radius: 7px;
  border: 1px dashed rgba(233, 225, 207, 0.24);
  background: rgba(233, 225, 207, 0.03);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 4px;
  transition: transform 150ms cubic-bezier(0.22, 1.4, 0.36, 1), border-color 140ms ease, box-shadow 140ms ease;
}

.iw-wick-slot.is-filled {
  border-style: solid;
  border-color: var(--wick-color, ${UI_THEME.borderStrong});
  background: linear-gradient(180deg, rgba(33, 29, 25, 0.94), rgba(21, 18, 14, 0.96));
  cursor: default;
}

.iw-wick-slot.is-filled.is-dual {
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--wick-color) 25%, #1A1714),
    color-mix(in srgb, var(--wick-secondary) 25%, #1A1714)
  );
  box-shadow: inset 0 0 0 1px rgba(242, 179, 91, 0.28);
}

.iw-wick-slot.is-temporary {
  border-style: dashed;
}
.iw-wick-slot.is-draggable {
  cursor: grab;
}
.iw-wick-slot.is-dragging {
  opacity: 0.45;
  transform: scale(0.94);
}
.iw-wick-slot.is-drop-target {
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 2px rgba(242, 179, 91, 0.65);
  transform: translateY(-3px);
}
.iw-wick-slot.is-pulsing {
  animation: iw-wick-pulse 400ms cubic-bezier(0.22, 1.4, 0.36, 1);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 16px rgba(242, 179, 91, 0.65);
}

.iw-wick-order-num {
  position: absolute;
  top: 2px;
  left: 4px;
  font-size: 9px;
  color: rgba(233, 225, 207, 0.5);
  font-variant-numeric: tabular-nums;
}

.iw-wick-dual-badge {
  position: absolute;
  top: -6px;
  right: -5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: ${UI_THEME.inkBlack};
  border: 1px solid ${UI_THEME.lanternWarm};
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.55);
}

.iw-wick-sect-dot {
  position: absolute;
  top: 3px;
  right: 4px;
  display: inline-flex;
}

.iw-wick-stack-badge {
  position: absolute;
  bottom: 2px;
  right: 3px;
  font-size: 10px;
  font-weight: 700;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(242, 179, 91, 0.22);
  border: 1px solid rgba(242, 179, 91, 0.55);
  color: #FFF1C2;
  font-variant-numeric: tabular-nums;
}

.iw-wick-name {
  font-size: 11px;
  font-weight: 700;
  line-height: 1.15;
  text-align: center;
  color: ${UI_THEME.xuanPaper};
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.iw-wick-empty-label {
  font-size: 11px;
  color: rgba(233, 225, 207, 0.34);
}

.iw-wick-pulse-float {
  position: absolute;
  bottom: -22px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  background: ${UI_THEME.inkBlack};
  border: 1px solid ${UI_THEME.lanternWarm};
  color: #FFF4D6;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.65);
  animation: iw-float-down 620ms ease-out forwards;
  z-index: 48;
}

.iw-wick-tooltip {
  position: absolute;
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  width: 232px;
  padding: 9px 11px;
  border-radius: 7px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1px solid ${UI_THEME.borderStrong};
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.72);
  display: none;
  flex-direction: column;
  gap: 5px;
  pointer-events: none;
  z-index: 45;
  text-align: left;
}
.iw-wick-slot:hover .iw-wick-tooltip {
  display: flex;
}
.iw-tip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-tip-title {
  font-size: 13px;
  font-weight: 700;
  color: #FFF5E2;
}
.iw-tip-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-tip-pill {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid rgba(233, 225, 207, 0.25);
  background: rgba(233, 225, 207, 0.08);
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
}
.iw-tip-short {
  font-size: 12px;
  font-weight: 700;
  color: ${UI_THEME.lanternWarm};
}
.iw-tip-desc {
  font-size: 11px;
  line-height: 1.45;
  color: #D7CBB8;
}
.iw-tip-flavor {
  font-size: 10px;
  font-style: italic;
  color: #9E917E;
}

/* --------------------- Sect 2/3/5 Resonance Strip --------------------- */
.iw-sect-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  pointer-events: auto;
}
.iw-sect-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  background: rgba(21, 18, 14, 0.86);
  border: 1px solid rgba(233, 225, 207, 0.22);
  color: #CFC3AF;
  font-variant-numeric: tabular-nums;
}
.iw-sect-pill.is-active {
  border-color: var(--sect-color);
  background: color-mix(in srgb, var(--sect-color) 24%, #15120E);
  color: #FFF5E4;
}
.iw-sect-progress {
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-sect-dots {
  display: inline-flex;
  gap: 2px;
  margin-left: 2px;
}
.iw-sect-step {
  font-size: 10px;
  padding: 0 3px;
  border-radius: 3px;
  color: rgba(233, 225, 207, 0.42);
}
.iw-sect-step.is-reached {
  background: var(--sect-color);
  color: #15120E;
  font-weight: 800;
}

/* --------------------- Score Explosion (Player Overhead Anchorable) --------------------- */
.iw-score-stage {
  position: absolute;
  top: 132px;
  left: 50%;
  transform: translate(-50%, 0);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  pointer-events: none;
  z-index: 32;
  min-width: 270px;
}
.iw-score-stage.is-anchored {
  transform: translate(-50%, -100%);
}
.iw-score-stage.is-anchored-below {
  transform: translate(-50%, 0);
}
.iw-score-stage.is-hidden {
  opacity: 0;
  visibility: hidden;
  transition: opacity 200ms ease;
}

.iw-score-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 10px 18px 12px;
  border-radius: 9px;
  background-color: #EFE7D6;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(180deg, #F5EFE2 0%, ${UI_THEME.xuanPaper} 100%);
  color: ${UI_THEME.inkBlack};
  border: 2px solid ${UI_THEME.inkBlack};
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.72), 0 0 18px rgba(242, 179, 91, 0.36);
  min-width: 286px;
}

.iw-score-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.05em;
}

.iw-fusion-banner {
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 800;
  color: #FFFDF8;
  background: linear-gradient(90deg, var(--f-c1), var(--f-c2));
  border: 1px solid ${UI_THEME.inkBlack};
  animation: iw-fusion-sweep 240ms ease-out;
}

.iw-score-equation {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  font-variant-numeric: tabular-nums;
}
.iw-score-box {
  min-width: 78px;
  padding: 4px 11px;
  border-radius: 6px;
  text-align: center;
  font-size: 21px;
  font-weight: 900;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.iw-score-box.is-chips {
  background: #1C2E34;
  color: #D0EFF5;
  border: 1.5px solid ${UI_THEME.elements.frost};
}
.iw-score-box.is-mult {
  background: #2C1D1A;
  color: #F6DFC9;
  border: 1.5px solid ${UI_THEME.inkBlack};
}
.iw-score-box.is-pop {
  animation: iw-num-pop 150ms cubic-bezier(0.22, 1.5, 0.36, 1);
}
.iw-score-times {
  font-size: 19px;
  font-weight: 900;
  color: #3A322A;
}

.iw-score-fly-zone {
  position: relative;
  height: 23px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}
.iw-score-fly-pill {
  position: absolute;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
  background: ${UI_THEME.inkBlack};
  color: ${UI_THEME.xuanPaper};
  border: 1px solid #594B40;
  font-variant-numeric: tabular-nums;
  animation: iw-step-fly 340ms cubic-bezier(0.18, 1.25, 0.32, 1) forwards;
}
.iw-score-fly-pill.tone-chips {
  border-color: ${UI_THEME.elements.frost};
  color: #C7ECF2;
}
.iw-score-fly-pill.tone-add_mult {
  border-color: ${UI_THEME.lanternWarm};
  color: #FFE9C0;
}
.iw-score-fly-pill.tone-mul_mult {
  background: #2F2312;
  border-color: ${UI_THEME.lanternWarm};
  color: #FFE49E;
}

.iw-score-final-stamp {
  display: none;
  align-items: center;
  gap: 8px;
  padding: 4px 16px;
  border-radius: 6px;
  border: 2px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CF86, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-size: 25px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  box-shadow: 0 4px 14px rgba(242, 179, 91, 0.45);
}
.iw-score-final-stamp.is-visible {
  display: inline-flex;
  animation: iw-seal-slam 260ms cubic-bezier(0.22, 1.5, 0.36, 1) forwards;
}
.iw-score-subtags {
  display: flex;
  gap: 6px;
  font-size: 11px;
  font-weight: 700;
}
.iw-score-subtag {
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(26, 23, 20, 0.12);
  color: #2F2821;
  font-variant-numeric: tabular-nums;
}

/* --------------------- Bottom-Center Hand & Cast Bar --------------------- */
.iw-hand-dock {
  position: absolute;
  bottom: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 24px);
  z-index: 18;
}

.iw-preview-ribbon {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  padding: 7px 15px;
  min-height: 38px;
  font-size: 13px;
  border-color: rgba(242, 179, 91, 0.38);
  transition: opacity 130ms ease, transform 130ms ease;
}
.iw-preview-ribbon.is-empty {
  opacity: 0;
  transform: translateY(6px);
  pointer-events: none;
}

.iw-preview-hand-name {
  font-size: 15px;
  font-weight: 800;
  color: #FFF4DD;
}
.iw-preview-lv {
  font-size: 11px;
  color: ${UI_THEME.lanternWarm};
  margin-left: 3px;
  font-variant-numeric: tabular-nums;
}
.iw-preview-math {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-variant-numeric: tabular-nums;
  font-weight: 800;
}
.iw-chip-badge {
  padding: 1px 7px;
  border-radius: 5px;
  background: rgba(62, 124, 140, 0.28);
  border: 1px solid ${UI_THEME.elements.frost};
  color: #CFEFF5;
}
.iw-mult-badge {
  padding: 1px 7px;
  border-radius: 5px;
  background: rgba(242, 179, 91, 0.18);
  border: 1px solid rgba(242, 179, 91, 0.55);
  color: #FFE8BC;
}
.iw-approx-score {
  padding: 2px 9px;
  border-radius: 5px;
  background: ${UI_THEME.lanternWarm};
  color: ${UI_THEME.inkBlack};
  font-size: 14px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}
.iw-spell-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #FFFDF8;
  background: var(--spell-bg, #4A4038);
}
.iw-ink-trigger-badge {
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(107, 74, 138, 0.32);
  border: 1px solid #B292CF;
  color: #EFE2FF;
}

.iw-hand-stage {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  padding: 10px 14px;
}

.iw-hand-cards {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 6px;
  min-height: 132px;
  min-width: 320px;
  padding: 12px 6px 4px;
}

.iw-card {
  --card-accent: ${UI_THEME.lanternWarm};
  --tilt-x: 0deg;
  --tilt-y: 0deg;
  --fan-rot: 0deg;
  --fan-y: 0px;
  position: relative;
  width: 76px;
  height: 112px;
  border-radius: 8px;
  background-color: ${UI_THEME.xuanPaper};
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(165deg, ${UI_THEME.xuanPaperLight} 0%, ${UI_THEME.xuanPaper} 65%, ${UI_THEME.xuanPaperDeep} 100%);
  color: ${UI_THEME.inkBlack};
  border: 2px solid ${UI_THEME.inkBlack};
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.45);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 6px;
  transform: perspective(420px) translateY(var(--fan-y)) rotate(var(--fan-rot)) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
  transition: transform 170ms cubic-bezier(0.22, 1.45, 0.36, 1), box-shadow 150ms ease, opacity 140ms ease, border-color 140ms ease;
  user-select: none;
}
.iw-card:hover {
  transform: perspective(420px) translateY(-12px) scale(1.05) rotate(0deg) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
  box-shadow: 0 14px 22px rgba(0, 0, 0, 0.55), 0 0 0 2px ${UI_THEME.lanternWarm};
  z-index: 6;
}
.iw-card.is-selected {
  transform: perspective(420px) translateY(-24px) scale(1.06) rotate(0deg) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 16px 26px rgba(0, 0, 0, 0.6), 0 0 12px rgba(242, 179, 91, 0.55);
  z-index: 8;
}
.iw-card.is-role-discard_plain {
  opacity: 0.72;
  border-style: dashed;
}
.iw-card.is-role-discard_ink_seal {
  border-color: ${UI_THEME.elements.shadow};
  box-shadow: 0 14px 22px rgba(0, 0, 0, 0.56), 0 0 12px rgba(107, 74, 138, 0.65);
}
.iw-card.is-burning-soon {
  animation: iw-burn-shake 0.75s ease-in-out infinite;
}

.iw-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
.iw-card-rank {
  font-size: 20px;
  font-weight: 900;
  line-height: 1;
  color: var(--card-accent);
  font-variant-numeric: tabular-nums;
}
.iw-card-seal {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 4px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 800;
  background: rgba(26, 23, 20, 0.9);
  color: ${UI_THEME.xuanPaper};
}
.iw-card-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
}
.iw-card-el-name {
  font-size: 11px;
  font-weight: 800;
  color: #362E27;
}
.iw-card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.iw-card-hotkey {
  width: 17px;
  height: 17px;
  border-radius: 4px;
  background: ${UI_THEME.inkBlack};
  color: ${UI_THEME.xuanPaper};
  font-size: 10px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}
.iw-card-role-tag {
  font-size: 9px;
  font-weight: 800;
  padding: 1px 4px;
  border-radius: 3px;
  background: rgba(26, 23, 20, 0.14);
  color: #362C24;
}
.iw-card-role-tag.is-scoring {
  background: var(--card-accent);
  color: #FFFDF8;
}
.iw-card-role-tag.is-ink-burst {
  background: ${UI_THEME.elements.shadow};
  color: #F7EBFF;
}

.iw-burn-gauge {
  position: absolute;
  top: -19px;
  left: 2px;
  right: 2px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  pointer-events: none;
}
.iw-burn-label {
  font-size: 9px;
  font-weight: 800;
  text-align: center;
  color: ${UI_THEME.lanternWarm};
  text-shadow: 0 1px 3px #000;
  white-space: nowrap;
}
.iw-burn-label.is-ink-seal {
  color: #DFC2FF;
}
.iw-burn-track {
  height: 4px;
  border-radius: 2px;
  background: rgba(21, 18, 14, 0.88);
  border: 1px solid rgba(242, 179, 91, 0.55);
  overflow: hidden;
}
.iw-burn-fill {
  height: 100%;
  background: linear-gradient(90deg, ${UI_THEME.lanternWarm}, ${UI_THEME.elements.thunder});
}
.iw-burn-fill.is-ink-seal {
  background: linear-gradient(90deg, ${UI_THEME.elements.shadow}, #D2B6EB);
}

/* --------------------- Hand Side Controls --------------------- */
.iw-hand-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 152px;
}
.iw-cast-btn {
  position: relative;
  overflow: hidden;
  pointer-events: auto;
  cursor: pointer;
  border: 1.5px solid ${UI_THEME.lanternWarm};
  border-radius: 7px;
  padding: 9px 10px;
  background: linear-gradient(180deg, #342B22, #1D1813);
  color: #FFF5E0;
  font-family: inherit;
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0.05em;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  transition: transform 120ms ease, background 120ms ease, opacity 120ms ease;
}
.iw-cast-btn:hover:not(:disabled) {
  background: linear-gradient(180deg, #473A2C, #272019);
  transform: translateY(-1px);
}
.iw-cast-btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
  border-color: rgba(233, 225, 207, 0.24);
}
.iw-cast-btn-sub {
  font-size: 10px;
  font-weight: 600;
  color: ${UI_THEME.lanternWarm};
}
.iw-cast-cd-overlay {
  position: absolute;
  inset: 0;
  background: rgba(15, 12, 10, 0.68);
  transform-origin: left center;
  pointer-events: none;
}

.iw-draw-bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-draw-meta {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: ${UI_THEME.inkMuted};
  font-variant-numeric: tabular-nums;
}
.iw-draw-track {
  height: 5px;
  border-radius: 3px;
  background: rgba(233, 225, 207, 0.12);
  overflow: hidden;
}
.iw-draw-fill {
  height: 100%;
  background: linear-gradient(90deg, #9C8E7A, ${UI_THEME.lanternWarm});
}
.iw-sort-row {
  display: flex;
  gap: 4px;
}
.iw-sort-row .iw-btn-ghost {
  flex: 1;
  padding: 3px 4px;
  text-align: center;
}

/* --------------------- Scoring Sandbox Panel (计分沙盒) --------------------- */
.iw-sandbox-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(12, 10, 8, 0.72);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 18px;
  pointer-events: auto;
  z-index: 60;
}
.iw-sandbox-backdrop.is-open {
  display: flex;
}
.iw-sandbox-shell {
  width: min(1240px, 96vw);
  height: min(760px, 92vh);
  display: flex;
  flex-direction: column;
  padding: 14px 16px;
  gap: 10px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-sandbox-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 8px;
}
.iw-sandbox-title {
  font-size: 16px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  letter-spacing: 0.06em;
}
.iw-sandbox-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 330px 1fr 370px;
  gap: 12px;
}
.iw-sandbox-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  padding: 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.14);
  overflow-y: auto;
}
.iw-sb-h3 {
  margin: 0;
  font-size: 12px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  letter-spacing: 0.05em;
}
.iw-sb-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.iw-sb-card-editor {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 7px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.08);
  border-left: 3px solid var(--c-accent, ${UI_THEME.lanternWarm});
  font-size: 12px;
}
.iw-sb-select, .iw-sb-input {
  background: #1D1915;
  color: ${UI_THEME.xuanPaper};
  border: 1px solid rgba(233, 225, 207, 0.28);
  border-radius: 4px;
  padding: 2px 5px;
  font-family: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.iw-sb-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #DCD2BE;
}
.iw-sb-wick-catalog {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  overflow-y: auto;
  padding-right: 2px;
}
.iw-sb-wick-item {
  cursor: pointer;
  text-align: left;
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.85);
  border: 1px solid rgba(233, 225, 207, 0.2);
  border-left: 3px solid var(--w-accent, ${UI_THEME.miscColor});
  color: ${UI_THEME.xuanPaper};
  font-family: inherit;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.iw-sb-wick-item:hover {
  border-color: ${UI_THEME.lanternWarm};
}
.iw-sb-wick-item-head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 700;
}
.iw-sb-wick-item-eff {
  font-size: 10px;
  color: ${UI_THEME.inkMuted};
}
.iw-sb-equipped-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.iw-sb-eq-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  border-radius: 5px;
  font-size: 11px;
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.2);
  font-variant-numeric: tabular-nums;
}
.iw-sb-summary {
  padding: 10px 12px;
  border-radius: 7px;
  background: ${UI_THEME.xuanPaper};
  color: ${UI_THEME.inkBlack};
  border: 2px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.iw-sb-summary-big {
  font-size: 18px;
  font-weight: 900;
}
.iw-sb-log-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.iw-sb-log-table th, .iw-sb-log-table td {
  padding: 4px 5px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.12);
  text-align: left;
}
.iw-sb-log-table th {
  color: ${UI_THEME.lanternWarm};
  font-weight: 700;
  position: sticky;
  top: 0;
  background: #1B1713;
}
.iw-sb-play-btn {
  cursor: pointer;
  padding: 9px 12px;
  border-radius: 7px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CB7A, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.05em;
}
.iw-sb-play-btn:hover {
  filter: brightness(1.06);
}

/* --------------------- Three-Column Night Market (ShopUI) --------------------- */
.iw-shop-backdrop {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 42%, rgba(34, 28, 22, 0.92) 0%, rgba(21, 18, 14, 0.97) 75%);
  display: flex;
  flex-direction: column;
  padding: 14px 18px;
  gap: 10px;
  pointer-events: auto;
  z-index: 40;
}

.iw-shop-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 16px;
}

.iw-shop-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
}
.iw-shop-title {
  font-size: 19px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: ${UI_THEME.xuanPaper};
}
.iw-shop-econ-cluster {
  display: flex;
  align-items: center;
  gap: 10px;
}
.iw-shop-next-btn {
  cursor: pointer;
  padding: 9px 18px;
  border-radius: 7px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CB7A, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.06em;
  transition: transform 120ms ease, filter 120ms ease;
}
.iw-shop-next-btn:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.iw-shop-next-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  filter: none;
  transform: none;
}

.iw-shop-columns {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(340px, 1.15fr) minmax(320px, 1fr) minmax(350px, 1.05fr);
  gap: 12px;
}

.iw-shop-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px;
  gap: 10px;
}
.iw-shop-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 6px;
}
.iw-shop-col-title {
  font-size: 14px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  letter-spacing: 0.06em;
}
.iw-shop-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 2px;
}

/* Left Column: 8-slot Shelf Grid */
.iw-shelf-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.iw-shelf-card {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  padding: 9px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.2);
  border-top: 3px solid var(--shelf-accent, ${UI_THEME.lanternWarm});
  transition: border-color 130ms ease, background 130ms ease, transform 130ms ease;
}
.iw-shelf-card:hover:not(.is-sold) {
  background: rgba(233, 225, 207, 0.09);
  border-color: rgba(242, 179, 91, 0.55);
}
.iw-shelf-card.is-locked {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.08);
}
.iw-shelf-card.is-sold {
  opacity: 0.42;
  background: rgba(21, 18, 14, 0.5);
}
.iw-shelf-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}
.iw-shelf-name {
  font-size: 13px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
  display: flex;
  align-items: center;
  gap: 5px;
}
.iw-shelf-cat {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(233, 225, 207, 0.12);
  color: #D8CEBC;
  white-space: nowrap;
}
.iw-shelf-sub {
  font-size: 11px;
  color: ${UI_THEME.inkMuted};
}
.iw-shelf-effect {
  font-size: 11px;
  line-height: 1.4;
  color: #E7DEC9;
}
.iw-shelf-merge-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid ${UI_THEME.lanternWarm};
  color: #FFF2CC;
  align-self: flex-start;
}
.iw-shelf-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 10px;
}
.iw-stat-pro {
  padding: 1px 5px;
  border-radius: 3px;
  background: rgba(62, 124, 140, 0.26);
  color: #C9EDF3;
}
.iw-stat-con {
  padding: 1px 5px;
  border-radius: 3px;
  background: rgba(233, 225, 207, 0.1);
  color: #C7B9A3;
}
.iw-shelf-actions {
  display: flex;
  gap: 5px;
  margin-top: 2px;
}
.iw-shelf-buy-btn {
  flex: 1;
  cursor: pointer;
  padding: 5px 8px;
  border-radius: 5px;
  border: 1px solid rgba(242, 179, 91, 0.6);
  background: rgba(242, 179, 91, 0.2);
  color: #FFF4D6;
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.iw-shelf-buy-btn:hover:not(:disabled) {
  background: rgba(242, 179, 91, 0.34);
}
.iw-shelf-buy-btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
  border-color: rgba(233, 225, 207, 0.2);
  background: rgba(233, 225, 207, 0.06);
  color: ${UI_THEME.inkMuted};
}
.iw-shop-footer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-shop-toast {
  font-size: 11px;
  color: ${UI_THEME.lanternWarm};
  min-height: 16px;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Center Column: Deck & Wax Seals */
.iw-deck-services {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-service-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.iw-deck-mode-banner {
  padding: 5px 8px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(242, 179, 91, 0.16);
  border: 1px solid rgba(242, 179, 91, 0.48);
  color: #FFF0CC;
}
.iw-deck-stats-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: ${UI_THEME.inkMuted};
  font-variant-numeric: tabular-nums;
}
.iw-deck-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(66px, 1fr));
  gap: 6px;
}
.iw-deck-card {
  position: relative;
  padding: 6px 5px;
  border-radius: 6px;
  background: linear-gradient(170deg, ${UI_THEME.xuanPaperLight}, ${UI_THEME.xuanPaper});
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  cursor: default;
  transition: transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease;
}
.iw-deck-card.is-selectable {
  cursor: pointer;
}
.iw-deck-card.is-selectable:hover {
  transform: translateY(-3px);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.45), 0 0 0 1.5px ${UI_THEME.lanternWarm};
}
.iw-deck-card-top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}
.iw-deck-card-seal {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 1px 3px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 800;
  background: rgba(26, 23, 20, 0.9);
  color: ${UI_THEME.xuanPaper};
}

/* Right Column: 2-Second Build Overview */
.iw-overview-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 9px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-overview-subtitle {
  font-size: 11px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.iw-weapon-slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.iw-weapon-slot {
  padding: 5px 7px;
  border-radius: 5px;
  border: 1px dashed rgba(233, 225, 207, 0.22);
  background: rgba(21, 18, 14, 0.65);
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.iw-weapon-slot.is-filled {
  border-style: solid;
  border-color: rgba(233, 225, 207, 0.35);
}
.iw-weapon-slot.is-merge-match {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.22);
  box-shadow: 0 0 10px rgba(242, 179, 91, 0.45);
}
.iw-tier-pill {
  font-size: 10px;
  font-weight: 800;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(242, 179, 91, 0.24);
  color: #FFEBB8;
  font-variant-numeric: tabular-nums;
}
.iw-manual-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.iw-manual-cell {
  display: flex;
  justify-content: space-between;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(21, 18, 14, 0.55);
  color: ${UI_THEME.inkMuted};
}
.iw-manual-cell.is-upgraded {
  color: #FFEBB8;
  background: rgba(242, 179, 91, 0.16);
  border: 1px solid rgba(242, 179, 91, 0.4);
}
.iw-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 10px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.iw-stat-line {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  color: #DFD5C2;
}
.iw-stat-line .is-pos { color: #B9E5EC; font-weight: 700; }
.iw-stat-line .is-neg { color: #C2A88C; }
.iw-stat-line .is-cap { color: ${UI_THEME.lanternWarm}; font-weight: 800; }

/* Card Pack 3-Pick-1 Overlay */
.iw-pack-modal {
  position: absolute;
  inset: 0;
  background: rgba(12, 10, 8, 0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 55;
}
.iw-pack-box {
  padding: 18px 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  min-width: 420px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.lanternWarm};
}
.iw-pack-choices {
  display: flex;
  gap: 14px;
}

/* --------------------- Preview Stage (独立试玩工作台) --------------------- */
.iw-preview-arena-bg {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 48%, ${UI_THEME.xuanPaper} 0%, #D9CEB8 38%, #6D6255 68%, ${UI_THEME.nightInk} 92%);
  background-image:
    radial-gradient(circle at 50% 48%, rgba(242, 179, 91, 0.24) 0%, rgba(233, 225, 207, 0.88) 34%, rgba(21, 18, 14, 0.94) 84%),
    url("${XUAN_PAPER_GRAIN_URI}");
  pointer-events: none;
}
.iw-preview-walker-avatar {
  position: absolute;
  left: 50%;
  top: 46%;
  transform: translate(-50%, -50%);
  width: 44px;
  height: 54px;
  border-radius: 20px;
  background: radial-gradient(circle at 50% 42%, #FFF9E8 0%, #F4E9D2 58%, #D6C3A1 100%);
  border: 2px solid ${UI_THEME.inkBlack};
  box-shadow: 0 0 38px 14px rgba(242, 179, 91, 0.55);
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 900;
  color: ${UI_THEME.inkBlack};
}
.iw-preview-switcher {
  position: absolute;
  bottom: 8px;
  left: 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 8px;
  z-index: 95;
  max-width: 244px;
}
.iw-preview-switcher.is-compact {
  flex-direction: row;
  align-items: center;
  max-width: none;
  padding: 5px 8px;
}
.iw-preview-switcher-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

/* --------------------- Keyframes --------------------- */
@keyframes iw-urgent-pulse {
  from { opacity: 0.68; }
  to { opacity: 1; }
}
@keyframes iw-drawer-in {
  from { opacity: 0; transform: translateX(10px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes iw-wick-pulse {
  0% { transform: scale(1); }
  40% { transform: translateY(-6px) scale(1.09); }
  100% { transform: scale(1); }
}
@keyframes iw-float-down {
  0% { opacity: 0; transform: translate(-50%, -6px) scale(0.86); }
  28% { opacity: 1; transform: translate(-50%, 2px) scale(1.06); }
  100% { opacity: 0; transform: translate(-50%, 10px) scale(0.95); }
}
@keyframes iw-num-pop {
  0% { transform: scale(1); }
  50% { transform: scale(1.18); }
  100% { transform: scale(1); }
}
@keyframes iw-step-fly {
  0% { opacity: 0; transform: translateY(10px) scale(0.86); }
  30% { opacity: 1; transform: translateY(-2px) scale(1.05); }
  100% { opacity: 0; transform: translateY(-13px) scale(0.92); }
}
@keyframes iw-seal-slam {
  0% { opacity: 0; transform: scale(1.55) rotate(-4deg); }
  70% { opacity: 1; transform: scale(0.95) rotate(1deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes iw-fusion-sweep {
  from { opacity: 0; transform: scaleX(0.75); }
  to { opacity: 1; transform: scaleX(1); }
}
@keyframes iw-burn-shake {
  0%, 100% { transform: perspective(420px) translateY(var(--fan-y)) rotate(var(--fan-rot)); }
  50% { transform: perspective(420px) translateY(calc(var(--fan-y) - 3px)) rotate(var(--fan-rot)); }
}
`;

/** 幂等注入一次水墨样式表，避免重复 DOM 节点 */
export function injectInkwickStyles(doc: Document = document): void {
  if (doc.getElementById(UI_STYLE_ELEMENT_ID)) {
    return;
  }
  const style = doc.createElement('style');
  style.id = UI_STYLE_ELEMENT_ID;
  style.textContent = INKWICK_UI_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/** 安全 DOM 元素构建器：所有动态文本一律走 textContent，杜绝 innerHTML 注入隐患 */
export function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

/**
 * 仅用于写入本模块静态枚举生成的受控程序化 SVG 图形到独立图标节点。
 * 严禁传入任何动态业务文案。
 */
export function setTrustedSvg(host: HTMLElement, svgMarkup: string): void {
  host.innerHTML = svgMarkup;
}

/** 创建独立图标包裹 span 并写入受控静态 SVG */
export function createIconSpan(
  doc: Document,
  svgMarkup: string,
  className?: string,
): HTMLSpanElement {
  const span = createEl(doc, 'span', className);
  span.style.display = 'inline-flex';
  span.style.alignItems = 'center';
  span.style.justifyContent = 'center';
  setTrustedSvg(span, svgMarkup);
  return span;
}
