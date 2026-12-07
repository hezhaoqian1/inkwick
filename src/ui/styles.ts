import { INK_PALETTE } from '../data';
import type { ArenaMapId, ElementType, SectType } from '../sim/contracts';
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
  xuanPaperLight: '#F3ECDD',
  xuanPaperDeep: '#DDD2BC',
  xuanPaperSurface: 'rgba(243, 236, 221, 0.93)',
  nightInk: INK_PALETTE.nightInk,
  inkBlack: INK_PALETTE.inkBlack,
  inkSurface: 'rgba(21, 18, 14, 0.88)',
  inkSurfaceStrong: 'rgba(21, 18, 14, 0.96)',
  lanternWarm: INK_PALETTE.lanternWarm,
  inkText: '#F2EBD9',
  inkMuted: '#B8AC97',
  inkDarkText: INK_PALETTE.inkBlack,
  inkDarkMuted: '#5A4F43',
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
        <path class="iw-el-glyph-fill" d="M12.3 2.4C14.7 6.2 18.4 8.5 18.4 13.4C18.4 17.3 15.6 20.5 12 20.5C8.4 20.5 5.6 17.4 5.6 13.6C5.6 10.6 7.4 8.2 9.1 6.4C9.2 8.7 10.2 9.7 10.8 10.1C10.5 7.2 11.1 4.5 12.3 2.4Z" fill="${color}" stroke="#1A1714" stroke-width="1.25" stroke-linejoin="round"/>
        <path class="iw-el-glyph-cutout" d="M12 12.2C13.3 13.8 14.3 15.2 14.3 16.8C14.3 18.2 13.3 19.2 12 19.2C10.7 19.2 9.7 18.2 9.7 16.8C9.7 15.2 10.7 13.8 12 12.2Z" fill="#F3ECE0" opacity="0.9"/>
      </svg>`;
    case 'frost':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path class="iw-el-glyph-stroke" d="M12 2.5V21.5M3.8 7.2L20.2 16.8M20.2 7.2L3.8 16.8" stroke="${color}" stroke-width="2.1" stroke-linecap="round"/>
        <path class="iw-el-glyph-stroke" d="M9.6 4.8L12 7.1L14.4 4.8M9.6 19.2L12 16.9L14.4 19.2M5.2 10.5L7.9 9.6L7.3 6.7M18.8 13.5L16.1 14.4L16.7 17.3" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle class="iw-el-glyph-stroke iw-el-glyph-core" cx="12" cy="12" r="2.6" fill="#E9F5F7" stroke="${color}" stroke-width="1.6"/>
      </svg>`;
    case 'thunder':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path class="iw-el-glyph-fill" d="M13.8 2.2L5.6 13.2H11.5L9.9 21.8L18.6 10.4H12.7L13.8 2.2Z" fill="${color}" stroke="#1A1714" stroke-width="1.2" stroke-linejoin="round"/>
      </svg>`;
    case 'shadow':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path class="iw-el-glyph-fill" d="M16.8 4.4C14.4 3.5 11.4 3.9 9.1 5.8C5.6 8.6 5.2 13.8 8.2 17.2C10.8 20.1 15.1 20.7 18.4 18.8C15.1 19 12.1 17 11.2 13.9C10.2 10.4 12.2 6.5 16.8 4.4Z" fill="${color}" stroke="#1A1714" stroke-width="1.2" stroke-linejoin="round"/>
        <circle class="iw-el-glyph-dot" cx="16.4" cy="9.4" r="1.7" fill="#E9E1CF"/>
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
  const accent = secondaryColor ?? UI_THEME.inkBlack;
  switch (category) {
    case 'chips':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <polygon points="14,3 24,9 24,19 14,25 4,19 4,9" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="1.8"/>
        <circle cx="14" cy="14" r="4.5" fill="${color}" stroke="${accent}" stroke-width="1.4"/>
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

/** 纸灯充能点 SVG（用于左上冲刺充能显示，宣纸/夜墨双背景均高可读） */
export function renderLanternSvg(active: boolean, size = 18): string {
  const body = active ? UI_THEME.lanternWarm : '#D2C8B5';
  const glow = active ? '#FFF9E6' : '#9B907E';
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M7.5 3H12.5M7.5 17H12.5" stroke="#1A1714" stroke-width="1.6" stroke-linecap="round"/>
    <rect x="5" y="4.5" width="10" height="11" rx="4.5" fill="${body}" stroke="#1A1714" stroke-width="1.35"/>
    <ellipse cx="10" cy="10" rx="2.4" ry="3.5" fill="${glow}" opacity="${active ? '0.95' : '0.45'}"/>
  </svg>`;
}

/** 阵图师专属八角罗盘三才墨阵 SVG（松玉青，零红橙危色） */
export function renderFormationSvg(size = 20): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <polygon points="10,2 15.6,4.4 18,10 15.6,15.6 10,18 4.4,15.6 2,10 4.4,4.4" fill="#1C4F46" stroke="#52C4A8" stroke-width="1.25"/>
    <polygon points="10,4.6 14.8,13.6 5.2,13.6" fill="rgba(82,196,168,0.28)" stroke="#D9F6ED" stroke-width="1.15" stroke-linejoin="round"/>
    <circle cx="10" cy="4.6" r="1.45" fill="#F2B35B"/>
    <circle cx="14.8" cy="13.6" r="1.45" fill="#F2B35B"/>
    <circle cx="5.2" cy="13.6" r="1.45" fill="#F2B35B"/>
    <circle cx="10" cy="10.6" r="1.2" fill="#D9F6ED"/>
  </svg>`;
}

/** 斗场地图微型格局 SVG（宣纸古庭：开阔方庭；曲水墨庭：宽卷四灯柱 + 南北曲水与中央石桥；墨竹寒庭：六簇寒竹 + 四向霜径加速带） */
export function renderArenaMapSvg(mapId: ArenaMapId, size = 16): string {
  if (mapId === 'bamboo_grove') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="1.8" y="3" width="16.4" height="14" rx="2" fill="#142329" stroke="#63B8D6" stroke-width="1.2"/>
      <rect x="2.8" y="5.6" width="1.6" height="8.8" rx="0.7" fill="#7DD0EC" opacity="0.82"/>
      <rect x="15.6" y="5.6" width="1.6" height="8.8" rx="0.7" fill="#7DD0EC" opacity="0.82"/>
      <rect x="6.4" y="4" width="7.2" height="1.5" rx="0.7" fill="#7DD0EC" opacity="0.82"/>
      <rect x="6.4" y="14.5" width="7.2" height="1.5" rx="0.7" fill="#7DD0EC" opacity="0.82"/>
      <circle cx="7.2" cy="7.3" r="1.2" fill="#65C59A" stroke="#10201A" stroke-width="0.65"/>
      <circle cx="12.8" cy="7.3" r="1.2" fill="#65C59A" stroke="#10201A" stroke-width="0.65"/>
      <circle cx="5.9" cy="10" r="1.2" fill="#65C59A" stroke="#10201A" stroke-width="0.65"/>
      <circle cx="14.1" cy="10" r="1.2" fill="#65C59A" stroke="#10201A" stroke-width="0.65"/>
      <circle cx="7.2" cy="12.7" r="1.2" fill="#65C59A" stroke="#10201A" stroke-width="0.65"/>
      <circle cx="12.8" cy="12.7" r="1.2" fill="#65C59A" stroke="#10201A" stroke-width="0.65"/>
      <circle cx="10" cy="10" r="1.05" fill="#F2B35B" opacity="0.9"/>
    </svg>`;
  }
  if (mapId === 'winding_pavilion') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="1.5" y="3.5" width="17" height="13" rx="2" fill="#1A2926" stroke="#52C4A8" stroke-width="1.2"/>
      <rect x="2.6" y="4.8" width="5.4" height="2" rx="0.8" fill="#3E7C8C" opacity="0.85"/>
      <rect x="12" y="4.8" width="5.4" height="2" rx="0.8" fill="#3E7C8C" opacity="0.85"/>
      <rect x="2.6" y="13.2" width="5.4" height="2" rx="0.8" fill="#3E7C8C" opacity="0.85"/>
      <rect x="12" y="13.2" width="5.4" height="2" rx="0.8" fill="#3E7C8C" opacity="0.85"/>
      <rect x="8.6" y="4.4" width="2.8" height="2.6" rx="0.6" fill="#E9E1CF"/>
      <rect x="8.6" y="13" width="2.8" height="2.6" rx="0.6" fill="#E9E1CF"/>
      <circle cx="6.2" cy="8.4" r="1.3" fill="#F2B35B" stroke="#1A1714" stroke-width="0.7"/>
      <circle cx="13.8" cy="8.4" r="1.3" fill="#F2B35B" stroke="#1A1714" stroke-width="0.7"/>
      <circle cx="6.2" cy="11.6" r="1.3" fill="#F2B35B" stroke="#1A1714" stroke-width="0.7"/>
      <circle cx="13.8" cy="11.6" r="1.3" fill="#F2B35B" stroke="#1A1714" stroke-width="0.7"/>
    </svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" fill="#2A241C" stroke="#F2B35B" stroke-width="1.2"/>
    <path d="M5 6.5V5.5H6.5M15 6.5V5.5H13.5M5 13.5V14.5H6.5M15 13.5V14.5H13.5" stroke="#E9E1CF" stroke-width="1.05" stroke-linecap="round" opacity="0.75"/>
    <circle cx="10" cy="10" r="1.8" fill="#F2B35B"/>
  </svg>`;
}

/** 墨滴货币 SVG（小而亮的黑色水滴带暖光高光） */
export function renderInkDropSvg(size = 16): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M10 2.2C10 2.2 15.8 8.7 15.8 12.6C15.8 15.8 13.2 18.2 10 18.2C6.8 18.2 4.2 15.8 4.2 12.6C4.2 8.7 10 2.2 10 2.2Z" fill="${UI_THEME.inkBlack}" stroke="#6B6257" stroke-width="1.2"/>
    <path d="M7.8 12.8C7.8 14.2 8.8 15.3 10.2 15.4" stroke="${UI_THEME.lanternWarm}" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`;
}

export type CastBurstSvgShape =
  | 'dual_lotus_ring'
  | 'lightning_sigil_ring'
  | 'frost_crystal_hex'
  | 'shadow_crescent_cross'
  | 'ember_flame_halo'
  | 'ink_ripple';

/**
 * 成牌爆发中央空心水墨几何纹章 SVG（严守 §7：空心通透绝不遮敌，仅内部 SVG 线条着色，无容器红橙外框/外发光）：
 * - lightning_sigil_ring：雷门顺子 12 角锯齿雷环 + 四向折线闪电
 * - frost_crystal_hex：霜门同素双层六角冰晶 + 六向雪花晶棱与冰菱
 * - shadow_crescent_cross：影门重牌双新月墨弧 + 交叉双墨刃斩痕
 * - dual_lotus_ring：并蒂融合双色八瓣并蒂莲环 + 双轨流转虚环
 * - ember_flame_halo：烬门伴弃八向回旋空心墨焰环
 * - ink_ripple：常规低阶轻墨水波纹
 */
export function renderCastBurstEmblemSvg(
  shape: CastBurstSvgShape,
  primaryColor: string,
  secondaryColor: string,
  size = 256,
): string {
  const ink = UI_THEME.inkBlack;
  switch (shape) {
    case 'lightning_sigil_ring':
      return `<svg class="iw-cast-burst-svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <polygon points="120,6 139,46 182,20 174,64 222,62 192,99 234,120 192,141 222,178 174,176 182,220 139,194 120,234 101,194 58,220 66,176 18,178 48,141 6,120 48,99 18,62 66,64 58,20 101,46" fill="${primaryColor}" fill-opacity="0.22" stroke="${ink}" stroke-width="6.5" stroke-linejoin="miter"/>
        <polygon points="120,6 139,46 182,20 174,64 222,62 192,99 234,120 192,141 222,178 174,176 182,220 139,194 120,234 101,194 58,220 66,176 18,178 48,141 6,120 48,99 18,62 66,64 58,20 101,46" fill="none" stroke="${primaryColor}" stroke-width="4" stroke-linejoin="miter"/>
        <circle cx="120" cy="120" r="64" stroke="${ink}" stroke-width="4.2" stroke-dasharray="12 8"/>
        <circle cx="120" cy="120" r="64" stroke="${secondaryColor}" stroke-width="2.6" stroke-dasharray="12 8"/>
        <path d="M120,12 L108,44 L130,47 L116,76" stroke="${ink}" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M120,12 L108,44 L130,47 L116,76" stroke="${secondaryColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M120,228 L132,196 L110,193 L124,164" stroke="${ink}" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M120,228 L132,196 L110,193 L124,164" stroke="${secondaryColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M12,120 L44,132 L47,110 L76,124" stroke="${ink}" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M12,120 L44,132 L47,110 L76,124" stroke="${secondaryColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M228,120 L196,108 L193,130 L164,116" stroke="${ink}" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M228,120 L196,108 L193,130 L164,116" stroke="${secondaryColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;

    case 'frost_crystal_hex':
      return `<svg class="iw-cast-burst-svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <polygon points="120,12 214,66 214,174 120,228 26,174 26,66" fill="${primaryColor}" fill-opacity="0.20" stroke="${ink}" stroke-width="6.5" stroke-linejoin="round"/>
        <polygon points="120,12 214,66 214,174 120,228 26,174 26,66" fill="none" stroke="${primaryColor}" stroke-width="4.2" stroke-linejoin="round"/>
        <polygon points="120,38 191,79 191,161 120,202 49,161 49,79" stroke="${ink}" stroke-width="4.4" stroke-linejoin="round"/>
        <polygon points="120,38 191,79 191,161 120,202 49,161 49,79" stroke="${secondaryColor}" stroke-width="2.6" stroke-linejoin="round"/>
        <path d="M120,14 V66 M120,174 V226 M28,67 L72,92 M168,148 L212,173 M212,67 L168,92 M72,148 L28,173" stroke="${ink}" stroke-width="6.6" stroke-linecap="round"/>
        <path d="M120,14 V66 M120,174 V226 M28,67 L72,92 M168,148 L212,173 M212,67 L168,92 M72,148 L28,173" stroke="${primaryColor}" stroke-width="3.8" stroke-linecap="round"/>
        <path d="M100,38 L120,56 L140,38 M100,202 L120,184 L140,202 M40,98 L65,89 L59,64 M200,142 L175,151 L181,176 M200,98 L175,89 L181,64 M40,142 L65,151 L59,176" stroke="${ink}" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M100,38 L120,56 L140,38 M100,202 L120,184 L140,202 M40,98 L65,89 L59,64 M200,142 L175,151 L181,176 M200,98 L175,89 L181,64 M40,142 L65,151 L59,176" stroke="${secondaryColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        <polygon points="120,4 130,18 120,32 110,18" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
        <polygon points="120,208 130,222 120,236 110,222" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
        <polygon points="214,56 228,66 214,76 200,66" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
        <polygon points="26,164 40,174 26,184 12,174" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
        <polygon points="214,164 228,174 214,184 200,174" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
        <polygon points="26,56 40,66 26,76 12,66" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
      </svg>`;

    case 'shadow_crescent_cross':
      return `<svg class="iw-cast-burst-svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <path d="M98,18 C36,30 8,90 26,152 C40,196 78,220 120,224 C80,206 56,166 56,120 C56,74 80,34 98,18 Z" fill="${primaryColor}" fill-opacity="0.40" stroke="${ink}" stroke-width="5.2" stroke-linejoin="round"/>
        <path d="M98,18 C36,30 8,90 26,152 C40,196 78,220 120,224 C80,206 56,166 56,120 C56,74 80,34 98,18 Z" fill="none" stroke="${primaryColor}" stroke-width="3.2" stroke-linejoin="round"/>
        <path d="M142,222 C204,210 232,150 214,88 C200,44 162,20 120,16 C160,34 184,74 184,120 C184,166 160,206 142,222 Z" fill="${primaryColor}" fill-opacity="0.40" stroke="${ink}" stroke-width="5.2" stroke-linejoin="round"/>
        <path d="M142,222 C204,210 232,150 214,88 C200,44 162,20 120,16 C160,34 184,74 184,120 C184,166 160,206 142,222 Z" fill="none" stroke="${primaryColor}" stroke-width="3.2" stroke-linejoin="round"/>
        <path d="M28,28 Q112,96 212,212" stroke="${ink}" stroke-width="9" stroke-linecap="round"/>
        <path d="M28,28 Q112,96 212,212" stroke="${secondaryColor}" stroke-width="4.2" stroke-linecap="round"/>
        <path d="M212,28 Q128,96 28,212" stroke="${ink}" stroke-width="9" stroke-linecap="round"/>
        <path d="M212,28 Q128,96 28,212" stroke="${secondaryColor}" stroke-width="4.2" stroke-linecap="round"/>
        <circle cx="120" cy="120" r="68" stroke="${primaryColor}" stroke-width="3.2" stroke-dasharray="16 10"/>
        <circle cx="120" cy="20" r="6.5" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
        <circle cx="120" cy="220" r="6.5" fill="${secondaryColor}" stroke="${ink}" stroke-width="2"/>
      </svg>`;

    case 'dual_lotus_ring':
      return `<svg class="iw-cast-burst-svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <path d="M120,8 C142,32 142,58 120,78 C98,58 98,32 120,8 Z M120,232 C142,208 142,182 120,162 C98,182 98,208 120,232 Z M8,120 C32,98 58,98 78,120 C58,142 32,142 8,120 Z M232,120 C208,98 182,98 162,120 C182,142 208,142 232,120 Z" fill="${primaryColor}" fill-opacity="0.34" stroke="${ink}" stroke-width="5.2" stroke-linejoin="round"/>
        <path d="M120,8 C142,32 142,58 120,78 C98,58 98,32 120,8 Z M120,232 C142,208 142,182 120,162 C98,182 98,208 120,232 Z M8,120 C32,98 58,98 78,120 C58,142 32,142 8,120 Z M232,120 C208,98 182,98 162,120 C182,142 208,142 232,120 Z" fill="none" stroke="${primaryColor}" stroke-width="3.4" stroke-linejoin="round"/>
        <path d="M38,38 C66,42 86,62 90,90 C62,86 42,66 38,38 Z M202,38 C198,66 178,86 150,90 C154,62 174,42 202,38 Z M38,202 C42,174 62,154 90,150 C86,178 66,198 38,202 Z M202,202 C174,198 154,178 150,150 C178,154 198,174 202,202 Z" fill="${secondaryColor}" fill-opacity="0.36" stroke="${ink}" stroke-width="5.2" stroke-linejoin="round"/>
        <path d="M38,38 C66,42 86,62 90,90 C62,86 42,66 38,38 Z M202,38 C198,66 178,86 150,90 C154,62 174,42 202,38 Z M38,202 C42,174 62,154 90,150 C86,178 66,198 38,202 Z M202,202 C174,198 154,178 150,150 C178,154 198,174 202,202 Z" fill="none" stroke="${secondaryColor}" stroke-width="3.4" stroke-linejoin="round"/>
        <circle cx="120" cy="120" r="84" stroke="${primaryColor}" stroke-width="3.8" stroke-dasharray="20 14"/>
        <circle cx="120" cy="120" r="70" stroke="${secondaryColor}" stroke-width="3.8" stroke-dasharray="14 20" stroke-dashoffset="16"/>
        <polygon points="120,52 129,66 120,80 111,66" fill="${UI_THEME.lanternWarm}" stroke="${ink}" stroke-width="1.8"/>
        <polygon points="120,160 129,174 120,188 111,174" fill="${UI_THEME.lanternWarm}" stroke="${ink}" stroke-width="1.8"/>
      </svg>`;

    case 'ember_flame_halo':
      return `<svg class="iw-cast-burst-svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <circle cx="120" cy="120" r="78" stroke="${ink}" stroke-width="5.8"/>
        <circle cx="120" cy="120" r="78" stroke="${primaryColor}" stroke-width="3.8"/>
        <circle cx="120" cy="120" r="62" stroke="${secondaryColor}" stroke-width="2.8" stroke-dasharray="10 8"/>
        <path d="M120,10 C140,30 134,54 120,68 C106,54 100,30 120,10 Z M120,230 C140,210 134,186 120,172 C106,186 100,210 120,230 Z M10,120 C30,100 54,106 68,120 C54,134 30,140 10,120 Z M230,120 C210,100 186,106 172,120 C186,134 210,140 230,120 Z" fill="${primaryColor}" fill-opacity="0.30" stroke="${ink}" stroke-width="4.4" stroke-linejoin="round"/>
        <path d="M120,10 C140,30 134,54 120,68 C106,54 100,30 120,10 Z M120,230 C140,210 134,186 120,172 C106,186 100,210 120,230 Z M10,120 C30,100 54,106 68,120 C54,134 30,140 10,120 Z M230,120 C210,100 186,106 172,120 C186,134 210,140 230,120 Z" fill="none" stroke="${primaryColor}" stroke-width="3" stroke-linejoin="round"/>
        <path d="M42,42 C68,46 82,66 80,82 C66,84 46,70 42,42 Z M198,42 C194,70 174,84 160,82 C158,66 172,46 198,42 Z M42,198 C46,170 66,156 80,158 C82,174 68,194 42,198 Z M198,198 C172,194 158,174 160,158 C174,156 194,170 198,198 Z" fill="${secondaryColor}" fill-opacity="0.34" stroke="${primaryColor}" stroke-width="2.8" stroke-linejoin="round"/>
      </svg>`;

    case 'ink_ripple':
    default:
      return `<svg class="iw-cast-burst-svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <circle cx="120" cy="120" r="88" stroke="${primaryColor}" stroke-width="3.2" stroke-opacity="0.72"/>
        <circle cx="120" cy="120" r="64" stroke="${secondaryColor}" stroke-width="2.2" stroke-dasharray="10 8" stroke-opacity="0.58"/>
      </svg>`;
  }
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

/* 浅色宣纸墨线面板（严守 ART_UI_DIRECTION.md §7 v1.1：战斗 HUD / 灯芯栏 / 预估条 / 抽屉统一宣纸风） */
.iw-paper-panel {
  pointer-events: auto;
  background-color: ${UI_THEME.xuanPaperSurface};
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(180deg, rgba(248, 243, 232, 0.95) 0%, rgba(239, 231, 214, 0.93) 100%);
  color: ${UI_THEME.inkDarkText};
  border: 1.5px solid ${UI_THEME.inkBlack};
  border-radius: 7px;
  box-shadow: 0 4px 14px rgba(26, 23, 20, 0.16), inset 0 1px 0 rgba(255, 252, 245, 0.72);
}

/* --------------------- HUD Top-Left (生命条 + 冲刺次数，宣纸墨线) --------------------- */
.iw-hud-tl {
  position: absolute;
  top: 12px;
  left: 14px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 204px;
  padding: 9px 11px;
}

.iw-hp-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
}
.iw-hp-bar {
  position: relative;
  flex: 1;
  height: 17px;
  border-radius: 5px;
  background: #3A322B;
  border: 1.5px solid ${UI_THEME.inkBlack};
  overflow: hidden;
}
.iw-hp-fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: linear-gradient(90deg, #9C3121, ${UI_THEME.elements.ember});
  transition: transform 140ms ease-out;
}
.iw-hp-fill.is-low {
  background: linear-gradient(90deg, #A33322, ${UI_THEME.elements.ember});
}
.iw-hp-text {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 800;
  color: #FFFDF8;
  text-shadow: 0 1px 2px rgba(21, 18, 14, 0.92);
  font-variant-numeric: tabular-nums;
}
.iw-armor-badge {
  font-size: 11px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(26, 23, 20, 0.08);
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkDarkText};
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-armor-badge.is-negative {
  background: rgba(242, 179, 91, 0.25);
  border-color: ${UI_THEME.inkBlack};
  color: #5C3908;
}

.iw-dash-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 700;
  color: ${UI_THEME.inkDarkMuted};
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
  background: rgba(26, 23, 20, 0.06);
}
.iw-dash-pip.is-ready {
  filter: drop-shadow(0 0 5px rgba(242, 179, 91, 0.78));
}
.iw-dash-refill-bar {
  position: absolute;
  bottom: -2px;
  left: 2px;
  right: 2px;
  height: 2.5px;
  background: rgba(26, 23, 20, 0.16);
  border-radius: 1px;
  overflow: hidden;
}
.iw-dash-refill-fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: ${UI_THEME.lanternWarm};
}

/* --------------------- HUD Top-Right (第几夜/20、倒计时、墨滴，宣纸墨线) --------------------- */
.iw-hud-tr {
  position: absolute;
  top: 12px;
  right: 14px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  padding: 9px 11px;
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
  font-weight: 900;
  letter-spacing: 0.05em;
  display: flex;
  align-items: center;
  gap: 6px;
  color: ${UI_THEME.inkDarkText};
  font-variant-numeric: tabular-nums;
}
.iw-boss-tag {
  font-size: 10px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 4px;
  background: ${UI_THEME.lanternWarm};
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  letter-spacing: 0.04em;
}
.iw-night-timer {
  font-variant-numeric: tabular-nums;
  font-size: 16px;
  font-weight: 900;
  color: ${UI_THEME.inkDarkText};
}
.iw-night-timer.is-urgent {
  color: #7D4A04;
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
.iw-paper-panel .iw-ink-balance {
  font-weight: 900;
  color: ${UI_THEME.inkDarkText};
}
.iw-interest-pill {
  font-size: 11px;
  font-weight: 700;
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
  font-weight: 800;
}
.iw-paper-panel .iw-interest-pill {
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid rgba(26, 23, 20, 0.36);
  color: #4A3310;
}
.iw-paper-panel .iw-interest-pill.is-max {
  background: ${UI_THEME.lanternWarm};
  border-color: ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
}

.iw-tr-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: ${UI_THEME.inkDarkMuted};
}
.iw-tr-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.iw-hud-codex-btn,
.iw-hud-settings-btn {
  padding: 3px 7px;
  font-size: 11px;
}
.iw-walker-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 4px;
  font-weight: 700;
  color: ${UI_THEME.xuanPaper};
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.24);
}
.iw-paper-panel .iw-walker-chip {
  font-weight: 800;
  color: ${UI_THEME.inkDarkText};
  background: rgba(26, 23, 20, 0.06);
  border: 1px solid rgba(26, 23, 20, 0.28);
}
.iw-walker-chip::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--walker-accent, ${UI_THEME.lanternWarm});
  flex: 0 0 auto;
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

/* 宣纸浅色按钮变体（用于 HUD / 手牌栏控制区） */
.iw-paper-panel .iw-btn-ghost,
.iw-hand-controls .iw-btn-ghost {
  background: rgba(247, 242, 230, 0.92);
  border: 1px solid rgba(26, 23, 20, 0.42);
  color: ${UI_THEME.inkDarkText};
  font-weight: 700;
}
.iw-paper-panel .iw-btn-ghost:hover,
.iw-hand-controls .iw-btn-ghost:hover {
  background: #FAF5E8;
  border-color: ${UI_THEME.inkBlack};
}
.iw-paper-panel .iw-btn-ghost.is-active,
.iw-hand-controls .iw-btn-ghost.is-active {
  background: ${UI_THEME.lanternWarm};
  border-color: ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  font-weight: 800;
}

/* --------------------- Build Quick-Peek Drawer (宣纸卷轴) --------------------- */
.iw-build-drawer {
  box-sizing: border-box;
  position: absolute;
  top: 106px;
  right: 14px;
  width: 336px;
  max-height: calc(100% - 288px);
  overflow-y: auto;
  padding: 7px 10px;
  display: none;
  flex-direction: column;
  gap: 5px;
  z-index: 26;
}
.iw-build-drawer.is-open {
  display: flex;
  animation: iw-drawer-in 150ms ease-out;
}
.iw-drawer-section-title {
  font-size: 11.5px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 1.5px;
  margin-bottom: 2px;
  letter-spacing: 0.05em;
}
.iw-paper-panel .iw-drawer-section-title {
  font-weight: 900;
  color: ${UI_THEME.inkDarkText};
  border-bottom: 1.5px solid rgba(26, 23, 20, 0.22);
}
.iw-drawer-list {
  display: flex;
  flex-direction: column;
  gap: 1.5px;
  font-size: 11px;
  line-height: 1.24;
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
.iw-paper-panel .iw-drawer-row {
  color: ${UI_THEME.inkDarkText};
}
.iw-paper-panel .iw-drawer-row-muted {
  color: ${UI_THEME.inkDarkMuted};
}
.iw-drawer-order-tip {
  margin-top: 3px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(242, 179, 91, 0.16);
  border: 1px solid rgba(150, 102, 28, 0.45);
  color: #FFEBB8;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.32;
}
.iw-paper-panel .iw-drawer-order-tip {
  background: rgba(242, 179, 91, 0.24);
  border-color: #96661C;
  color: #4A3006;
}
.iw-drawer-wick-name,
.iw-drawer-manual-name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  white-space: nowrap;
}
.iw-drawer-stack-pill {
  padding: 0 4px;
  border-radius: 3px;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.35;
  background: rgba(242, 179, 91, 0.22);
  border: 1px solid rgba(150, 102, 28, 0.52);
  color: #5C3D0C;
  font-variant-numeric: tabular-nums;
}
.iw-drawer-core-pill {
  padding: 0 4px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 900;
  line-height: 1.35;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  border: 1px solid rgba(242, 179, 91, 0.72);
  white-space: nowrap;
}

/* --------------------- Top-Center 5-Slot Wick Bar + Sect Counts (宣纸墨线) --------------------- */
.iw-wick-zone {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  z-index: 15;
}
.iw-wick-zone.is-inline {
  position: relative;
  top: auto;
  left: auto;
  transform: none;
  gap: 6px;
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
  padding: 6px 9px;
}

.iw-wick-arrow {
  font-size: 13px;
  color: rgba(26, 23, 20, 0.5);
  font-weight: 800;
  padding: 0 1px;
  pointer-events: none;
}

.iw-wick-slot {
  position: relative;
  width: 78px;
  height: 70px;
  border-radius: 6px;
  border: 1.5px dashed rgba(26, 23, 20, 0.32);
  background: rgba(243, 236, 221, 0.55);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 6px 4px 4px;
  transition: transform 150ms cubic-bezier(0.22, 1.4, 0.36, 1), border-color 140ms ease, box-shadow 140ms ease, background 140ms ease, opacity 140ms ease, filter 140ms ease;
}

.iw-wick-slot.is-filled {
  border-style: solid;
  border-color: ${UI_THEME.inkBlack};
  background-color: #EFE7D6;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(180deg, #F6F0E3 0%, #EAE0CC 100%);
  opacity: 0.9;
  filter: saturate(0.86);
  cursor: default;
}

.iw-wick-slot.is-filled:hover {
  opacity: 1;
  filter: saturate(1.04);
}

.iw-wick-color-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3.5px;
  border-radius: 4.5px 4.5px 0 0;
  background: var(--wick-color, ${UI_THEME.miscColor});
  pointer-events: none;
}

.iw-wick-slot.is-filled.is-dual .iw-wick-color-bar {
  background: linear-gradient(90deg, var(--wick-color) 0%, var(--wick-color) 50%, var(--wick-secondary) 50%, var(--wick-secondary) 100%);
}

.iw-wick-slot.is-filled.is-dual {
  box-shadow: inset 0 -1px 0 rgba(242, 179, 91, 0.45);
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
  box-shadow: 0 0 0 2px rgba(242, 179, 91, 0.72);
  transform: translateY(-3px);
}
.iw-wick-slot.is-pulsing {
  animation: iw-wick-pulse 400ms cubic-bezier(0.22, 1.4, 0.36, 1);
  opacity: 1;
  filter: saturate(1.18);
  background: #FFF9EB;
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1.5px ${UI_THEME.lanternWarm}, 0 0 18px rgba(242, 179, 91, 0.76);
}
.iw-wick-slot.is-pulsing.is-pulsing-alt {
  animation-name: iw-wick-pulse-alt;
}
.iw-wick-slot.is-pulsing-nerf {
  animation: iw-wick-pulse 380ms cubic-bezier(0.22, 1.2, 0.36, 1);
  opacity: 1;
  filter: saturate(0.48);
  background: #E2DFD9;
  border-color: #4E515B;
  box-shadow: 0 0 0 1.5px #5E616C, 0 4px 12px rgba(26, 23, 20, 0.32);
}
.iw-wick-slot.is-pulsing-nerf.is-pulsing-alt {
  animation-name: iw-wick-pulse-alt;
}
.iw-wick-slot.is-filled.is-preview-hit {
  opacity: 1;
  filter: saturate(1.12);
  background-color: #FBF4E2;
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.72), 0 4px 12px rgba(242, 179, 91, 0.28);
  transform: translateY(-2px);
}
.iw-wick-slot.is-filled.is-preview-nerf {
  opacity: 0.96;
  filter: saturate(0.55);
  background-color: #E3DFD7;
  border-color: #5A5C66;
  box-shadow: 0 2px 8px rgba(26, 23, 20, 0.2);
}
.iw-wick-slot.is-filled.is-preview-unmet {
  opacity: 0.94;
  filter: saturate(0.45);
  background-color: #E3DCCB;
  background-image: linear-gradient(180deg, #E8E1D0 0%, #DDD5C2 100%);
  border-color: rgba(26, 23, 20, 0.42);
}
.iw-wick-slot.is-filled.is-preview-unmet > .iw-icon,
.iw-wick-slot.is-filled.is-preview-unmet > .iw-wick-name,
.iw-wick-slot.is-filled.is-preview-unmet > .iw-wick-color-bar,
.iw-wick-slot.is-filled.is-preview-unmet > .iw-wick-sect-dot,
.iw-wick-slot.is-filled.is-preview-unmet > .iw-wick-dual-badge {
  opacity: 0.52;
}
.iw-wick-slot.is-filled.is-preview-passive {
  opacity: 0.96;
  filter: saturate(0.8);
}
.iw-wick-slot.is-filled.is-preview-passive > .iw-icon,
.iw-wick-slot.is-filled.is-preview-passive > .iw-wick-name {
  opacity: 0.78;
}
.iw-wick-preview-pill {
  position: absolute;
  bottom: -12px;
  left: 50%;
  transform: translateX(-50%);
  display: none;
  align-items: center;
  justify-content: center;
  height: 15px;
  max-width: 86px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  z-index: 12;
  background: ${UI_THEME.inkBlack};
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.xuanPaper};
  box-shadow: 0 2px 5px rgba(26, 23, 20, 0.26);
}
.iw-wick-preview-pill.tone-chips {
  background: #1C353C;
  border-color: ${UI_THEME.elements.frost};
  color: #D7F3F8;
}
.iw-wick-preview-pill.tone-add_mult {
  background: #2B2010;
  border-color: ${UI_THEME.lanternWarm};
  color: #FFEBB8;
}
.iw-wick-preview-pill.tone-mul_mult {
  background: #F6CF80;
  border-color: ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
}
.iw-wick-preview-pill.tone-neutral {
  background: #FBF4E2;
  border-color: #96661C;
  color: #4D3004;
}
.iw-wick-preview-pill.tone-nerf_mult {
  background: #303138;
  border-color: #777A84;
  color: #D6D9E2;
}
.iw-wick-preview-pill.tone-muted {
  background: #F4EDE0;
  border-color: rgba(26, 23, 20, 0.58);
  color: #2B241D;
  font-weight: 800;
  box-shadow: 0 1px 4px rgba(26, 23, 20, 0.22);
}
.iw-wick-preview-pill.is-passive_or_event {
  background: #EDE5D4;
  border-color: rgba(26, 23, 20, 0.48);
  color: #3A322A;
}
.iw-wick-slot.is-just-bought,
.iw-wick-slot.is-filled.is-just-bought {
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.65), 0 0 12px rgba(242, 179, 91, 0.35);
}
.iw-wick-slot.is-wick-target-slot {
  border-style: dashed;
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.16);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.45);
}

.iw-wick-order-num {
  position: absolute;
  top: 4px;
  left: 4px;
  font-size: 9px;
  font-weight: 700;
  color: rgba(26, 23, 20, 0.48);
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
  background: #F6F0E3;
  border: 1.5px solid ${UI_THEME.inkBlack};
  box-shadow: 0 2px 5px rgba(26, 23, 20, 0.25);
}

.iw-wick-sect-dot {
  position: absolute;
  top: 5px;
  right: 4px;
  display: inline-flex;
}

.iw-wick-stack-badge {
  position: absolute;
  top: -7px;
  left: 50%;
  right: auto;
  bottom: auto;
  transform: translateX(-50%);
  z-index: 4;
  pointer-events: none;
  white-space: nowrap;
  font-size: 9px;
  font-weight: 800;
  line-height: 1.2;
  padding: 0 4px;
  border-radius: 999px;
  background: ${UI_THEME.lanternWarm};
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  font-variant-numeric: tabular-nums;
}
.iw-wick-stack-badge.is-capped {
  background: #F7D782;
  border-color: #1A1714;
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55);
}

.iw-wick-name {
  font-size: 11px;
  font-weight: 800;
  line-height: 1.15;
  text-align: center;
  color: ${UI_THEME.inkDarkText};
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.iw-wick-empty-label {
  font-size: 10.5px;
  font-weight: 800;
  color: rgba(26, 23, 20, 0.56);
  line-height: 1.15;
  white-space: nowrap;
}
.iw-wick-empty-hint {
  font-size: 9px;
  font-weight: 700;
  color: rgba(26, 23, 20, 0.42);
  line-height: 1.1;
  white-space: nowrap;
}
.iw-wick-zone.is-inline .iw-wick-empty-hint {
  display: none;
}

.iw-wick-pulse-float {
  position: absolute;
  top: 0px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  background: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.lanternWarm};
  color: #FFF4D6;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  box-shadow: 0 3px 10px rgba(26, 23, 20, 0.42);
  animation: iw-float-up 620ms ease-out forwards;
  z-index: 48;
}
.iw-wick-pulse-float.is-nerf {
  background: #2C2D32;
  border-color: #848894;
  color: #D8DBE3;
}

.iw-wick-tooltip {
  position: absolute;
  top: calc(100% + 14px);
  left: 50%;
  transform: translateX(-50%);
  width: 236px;
  padding: 9px 11px;
  border-radius: 7px;
  background-color: #F6F0E3;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(180deg, #F9F4E9 0%, #EFE7D6 100%);
  border: 1.5px solid ${UI_THEME.inkBlack};
  box-shadow: 0 10px 26px rgba(26, 23, 20, 0.34);
  display: none;
  flex-direction: column;
  gap: 5px;
  pointer-events: none;
  z-index: 45;
  text-align: left;
  color: ${UI_THEME.inkDarkText};
}
.iw-wick-zone.is-inline .iw-wick-tooltip {
  top: calc(100% + 8px);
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
  font-weight: 900;
  color: ${UI_THEME.inkDarkText};
}
.iw-tip-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-tip-pill {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid rgba(233, 225, 207, 0.26);
  background: rgba(233, 225, 207, 0.08);
  color: ${UI_THEME.xuanPaper};
  font-variant-numeric: tabular-nums;
}
.iw-wick-tooltip .iw-tip-pill {
  border: 1px solid rgba(26, 23, 20, 0.28);
  background: rgba(26, 23, 20, 0.06);
  color: ${UI_THEME.inkDarkText};
}
.iw-wick-tooltip .iw-tip-phase-pill {
  border-color: rgba(62, 124, 140, 0.55);
  background: rgba(62, 124, 140, 0.14);
  color: #1A4E5A;
}
.iw-tip-short {
  font-size: 12px;
  font-weight: 800;
  color: #7A4B06;
}
.iw-tip-desc {
  font-size: 11px;
  line-height: 1.45;
  color: #362E26;
}
.iw-tip-order {
  margin-top: 1px;
  padding-top: 4px;
  border-top: 1px dashed rgba(26, 23, 20, 0.2);
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.38;
  color: #5C4420;
}
.iw-tip-flavor {
  font-size: 10px;
  font-style: italic;
  color: ${UI_THEME.inkMuted};
}
.iw-wick-tooltip .iw-tip-flavor {
  color: #6B5E50;
}

/* --------------------- Sect 2/3/5 Resonance Strip (宣纸墨线轻徽章) --------------------- */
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
  padding: 2.5px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(243, 236, 221, 0.9);
  border: 1px solid rgba(26, 23, 20, 0.32);
  color: #3B332A;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 2px 6px rgba(26, 23, 20, 0.12);
}
.iw-sect-pill.is-active {
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: #FAF5E8;
  color: ${UI_THEME.inkDarkText};
  box-shadow: 0 2px 8px rgba(26, 23, 20, 0.18);
}
.iw-sect-progress {
  font-weight: 900;
  color: ${UI_THEME.inkDarkText};
}
.iw-sect-specialty {
  padding: 0.5px 5px;
  border-radius: 3px;
  background: rgba(242, 179, 91, 0.28);
  border: 1px solid rgba(150, 102, 28, 0.45);
  color: #4D3004;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.2px;
}
.iw-sect-pill.iw-sect-build-lean {
  border: 1px solid rgba(150, 102, 28, 0.56);
  background: #FBF4E2;
  color: #4A3007;
}
.iw-sect-lean-label {
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.02em;
  color: #4A3007;
}
.iw-sect-dots {
  display: inline-flex;
  gap: 2px;
  margin-left: 2px;
}
.iw-sect-step {
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  color: rgba(26, 23, 20, 0.42);
}
.iw-sect-step.is-reached {
  background: var(--sect-color);
  color: #FFFDF8;
  font-weight: 800;
}

/* --------------------- Score Explosion (§7 双通道：手牌上方计分条 + 头顶 0.8s 最终大字) --------------------- */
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
.iw-score-stage.is-above-hand {
  top: auto;
  bottom: 256px;
  left: 50%;
  transform: translateX(-50%);
  width: calc(100% - 48px);
  min-width: 0;
}
.iw-score-stage.is-above-hand .iw-score-card {
  flex-direction: row;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 10px;
  padding: 7px 14px;
  min-width: 0;
  max-width: min(820px, 100%);
  border-width: 1.5px;
  box-shadow: 0 8px 20px rgba(26, 23, 20, 0.28), 0 0 14px rgba(242, 179, 91, 0.28);
}
.iw-score-stage.is-above-hand .iw-score-box {
  min-width: 58px;
  padding: 2px 8px;
  font-size: 17px;
}
.iw-score-stage.is-above-hand .iw-score-times {
  font-size: 15px;
  margin-top: 9px;
}
.iw-score-stage.is-above-hand .iw-score-fly-zone {
  width: auto;
  min-width: 120px;
  height: 22px;
}
.iw-score-stage.is-above-hand .iw-score-final-stamp {
  padding: 2px 11px;
  font-size: 19px;
}
.iw-score-stage.is-hidden {
  opacity: 0;
  visibility: hidden;
  transition: opacity 200ms ease;
}

/* 玩家头顶轻量化最终总分飘字层（无底框，0.8 秒淡出，分数越高字越大越亮） */
.iw-score-float-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 36;
  overflow: visible;
}
.iw-floating-final-score {
  position: absolute;
  transform: translate(-50%, -50%);
  z-index: 2;
  font-weight: 900;
  line-height: 1;
  white-space: nowrap;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  will-change: transform, opacity;
  animation: iw-final-float-800 800ms cubic-bezier(0.18, 0.9, 0.32, 1) forwards;
}
.iw-floating-final-score.tier-low {
  text-shadow: 0 1px 0 rgba(243, 236, 221, 0.95), 0 2px 6px rgba(26, 23, 20, 0.22);
}
.iw-floating-final-score.tier-medium {
  text-shadow:
    -1px -1px 0 rgba(243, 236, 221, 0.92),
    1px -1px 0 rgba(243, 236, 221, 0.92),
    -1px 1px 0 rgba(243, 236, 221, 0.92),
    1px 1px 0 rgba(243, 236, 221, 0.92),
    0 0 12px rgba(242, 179, 91, 0.72);
}
.iw-floating-final-score.tier-high {
  text-shadow:
    -1.5px -1.5px 0 ${UI_THEME.inkBlack},
    1.5px -1.5px 0 ${UI_THEME.inkBlack},
    -1.5px 1.5px 0 ${UI_THEME.inkBlack},
    1.5px 1.5px 0 ${UI_THEME.inkBlack},
    0 3px 10px rgba(26, 23, 20, 0.45),
    0 0 18px rgba(242, 179, 91, 0.85);
}
.iw-floating-final-score.tier-mega {
  text-shadow:
    -2px -2px 0 ${UI_THEME.inkBlack},
    2px -2px 0 ${UI_THEME.inkBlack},
    -2px 2px 0 ${UI_THEME.inkBlack},
    2px 2px 0 ${UI_THEME.inkBlack},
    0 4px 14px rgba(26, 23, 20, 0.55),
    0 0 26px rgba(242, 179, 91, 0.96);
  animation: iw-final-float-mega-800 800ms cubic-bezier(0.18, 0.9, 0.32, 1) forwards;
}

/* 战场中央成牌爆发空心流派几何纹章脉冲（严守 §7：全 px、无红橙外框/发光、pointer-events: none、空心不遮敌） */
.iw-cast-burst-emblem {
  position: absolute;
  transform: translate(-50%, -50%);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  will-change: transform, opacity;
  z-index: 1;
  animation: iw-cast-burst-expand 660ms cubic-bezier(0.16, 0.88, 0.3, 1) forwards;
}
.iw-cast-burst-emblem.is-intensity-0 {
  animation-duration: 420ms;
}
.iw-cast-burst-emblem.is-intensity-0 .iw-cast-burst-svg-wrap {
  opacity: 0.48;
}
.iw-cast-burst-emblem.is-intensity-1 {
  animation-duration: 480ms;
}
.iw-cast-burst-emblem.is-intensity-2 {
  animation-duration: 580ms;
}
.iw-cast-burst-emblem.is-intensity-3 {
  animation-duration: 680ms;
}
.iw-cast-burst-emblem.is-badge-only {
  width: auto;
  height: auto;
  z-index: 3;
  animation: iw-final-float-800 720ms cubic-bezier(0.18, 0.9, 0.32, 1) forwards;
}
.iw-cast-burst-emblem.is-badge-only .iw-cast-burst-badge {
  position: static;
  transform: none;
}
.iw-cast-burst-svg-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.iw-cast-burst-svg {
  display: block;
  overflow: visible;
}
.iw-cast-burst-badge {
  position: absolute;
  top: -10px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 11px;
  border-radius: 999px;
  background-color: ${UI_THEME.xuanPaperLight};
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  box-shadow: 0 3px 10px rgba(26, 23, 20, 0.34);
  font-size: 13px;
  font-weight: 800;
  line-height: 1.25;
  white-space: nowrap;
  letter-spacing: 0.03em;
  pointer-events: none;
}
.iw-cast-burst-badge-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1px solid ${UI_THEME.inkBlack};
  flex-shrink: 0;
}
.iw-cast-burst-badge-dot.is-dual {
  width: 12px;
  border-radius: 999px;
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
.iw-score-box-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.iw-score-box-tag {
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0.06em;
  color: rgba(26, 23, 20, 0.62);
}
.iw-score-stage.is-above-hand .iw-score-box-tag {
  font-size: 9px;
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
.iw-score-box.is-pop.is-pop-alt {
  animation-name: iw-num-pop-alt;
}
.iw-score-times {
  font-size: 19px;
  font-weight: 900;
  color: #3A322A;
  margin-top: 10px;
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
.iw-score-fly-pill.tone-nerf_mult {
  background: #2C2D32;
  border-color: #777A84;
  color: #D2D5DE;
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
.iw-score-final-stamp.is-visible.is-visible-alt {
  animation-name: iw-seal-slam-alt;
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

/* --------------------- Bottom-Center Hand & Cast Bar (§7 宣纸通透版) --------------------- */
.iw-hand-dock {
  position: absolute;
  bottom: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  max-width: calc(100% - 24px);
  pointer-events: none;
  z-index: 18;
  transition: opacity 150ms ease;
}
/* 斗场公平性透视态：敌人或朱红弹幕进入手牌背后时平滑半透明，零布局重排 */
.iw-hand-dock.is-threat-occluded {
  opacity: 1 !important;
}
.iw-hand-dock.is-threat-occluded .iw-card {
  opacity: 0.38;
}
.iw-hand-dock.is-threat-occluded .iw-card.is-selected {
  opacity: 0.62;
}
.iw-hand-dock.is-threat-occluded .iw-card.is-burning-soon,
.iw-hand-dock.is-threat-occluded .iw-card.is-burning {
  opacity: 0.72;
}
.iw-hand-dock.is-threat-occluded .iw-card.is-selected.is-role-discard_plain {
  opacity: 0.32;
}
.iw-hand-dock.is-threat-occluded .iw-hand-controls {
  opacity: 0.38;
}
.iw-hand-dock.is-threat-occluded .iw-preview-ribbon:not(.is-empty) {
  opacity: 0.62;
}
.iw-hand-dock.is-threat-occluded .iw-hand-stage::after {
  opacity: 0.38;
}

.iw-preview-ribbon {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 7px;
  padding: 5px 12px;
  width: max-content;
  max-width: min(100%, 1120px);
  min-height: 36px;
  font-size: 13px;
  pointer-events: none;
  transition: opacity 130ms ease, transform 130ms ease;
}
.iw-preview-ribbon.is-empty {
  opacity: 0;
  transform: translateY(6px);
  pointer-events: none;
}
.iw-preview-ribbon.is-synergy-hit {
  background: #FBF4E2;
  border-color: #96661C;
  box-shadow: 0 4px 14px rgba(150, 102, 28, 0.22);
}
.iw-preview-ribbon.is-mash-warn {
  background: #EAE5DC;
  border-color: #5A575E;
}
.iw-preview-ribbon.is-build-miss {
  background: #EAE5DC;
  border-color: #5A575E;
  box-shadow: 0 3px 10px rgba(26, 23, 20, 0.14);
}
.iw-preview-ribbon.is-build-ready {
  background: #FBF4E2;
  border-color: #96661C;
  box-shadow: 0 4px 12px rgba(26, 23, 20, 0.18);
}
.iw-preview-ribbon.is-build-near {
  background: #EEF4F2;
  border-color: #3D6660;
  box-shadow: 0 3px 10px rgba(26, 23, 20, 0.14);
}
.iw-preview-ribbon.is-burnout-warn {
  background: #F7EFE0;
  border-color: #8F6422;
  box-shadow: 0 3px 10px rgba(26, 23, 20, 0.16);
}
.iw-burnout-cue-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.03em;
}
.iw-burnout-cue-badge.is-ink-seal {
  background: #2D263E;
  color: #E8DCFF;
}
.iw-burnout-cue-hint {
  font-size: 12.5px;
  font-weight: 800;
  color: ${UI_THEME.inkDarkText};
}
.iw-build-ready-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.03em;
}
.iw-build-ready-badge.is-near {
  background: #234942;
  color: #DDF3EE;
}
.iw-build-ready-hint {
  font-size: 13px;
  font-weight: 800;
  color: ${UI_THEME.inkDarkText};
}
.iw-build-near-hint {
  font-size: 12.5px;
  font-weight: 800;
  color: #1F433D;
}
.iw-preview-swap-btn {
  cursor: pointer;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CB7A, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 11px;
  font-weight: 900;
  line-height: 1.25;
  white-space: nowrap;
  transition: filter 120ms ease, transform 120ms ease;
}
.iw-preview-swap-btn:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.iw-preview-break-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  background: #382711;
  border: 1px solid #D6A249;
  box-shadow: 0 1px 3px rgba(155, 106, 33, 0.22);
  color: #FCE9C0;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-hand-outs-pill,
.iw-hand-preserve-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(46, 138, 132, 0.14);
  border: 1px solid #2E8A84;
  color: #165954;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-superset-upgrade-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(46, 138, 132, 0.15), rgba(182, 132, 34, 0.18));
  border: 1px solid #2E8A84;
  color: #164F4A;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-hand-cycle-btn {
  cursor: pointer;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CE82, #DFA243);
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 11px;
  font-weight: 900;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: filter 120ms ease, transform 120ms ease;
}
.iw-hand-cycle-btn:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.iw-preview-ribbon.is-tutorial-coach {
  background: #FBF4E2;
  border-color: #96661C;
  box-shadow: 0 4px 12px rgba(26, 23, 20, 0.2);
}
.iw-preview-ribbon.is-tutorial-coach.is-tutorial-done {
  background: #EDF3E8;
  border-color: #365C47;
}
.iw-tutorial-title {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
}
.iw-preview-ribbon.is-tutorial-done .iw-tutorial-title {
  background: #234D38;
  color: #EFF7EC;
}
.iw-tutorial-hint {
  font-size: 13px;
  font-weight: 800;
  color: ${UI_THEME.inkDarkText};
}
.iw-tutorial-step-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(26, 23, 20, 0.08);
  border: 1px solid rgba(26, 23, 20, 0.34);
  color: #4A4036;
  font-variant-numeric: tabular-nums;
}
.iw-tutorial-step-pill.is-done {
  background: rgba(45, 102, 74, 0.16);
  border-color: #2D664A;
  color: #1E4B35;
}
.iw-tutorial-match-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 900;
  background: #2A1F0E;
  border: 1px solid #C6922B;
  color: #FFE8AC;
  letter-spacing: 0.02em;
}

.iw-preview-hand-name {
  font-size: 15px;
  font-weight: 900;
  color: ${UI_THEME.inkDarkText};
}
.iw-preview-lv {
  font-size: 11px;
  font-weight: 800;
  color: #7A4B06;
  margin-left: 3px;
  font-variant-numeric: tabular-nums;
}
.iw-preview-math {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-variant-numeric: tabular-nums;
  font-weight: 800;
  color: ${UI_THEME.inkDarkText};
}
.iw-chip-badge {
  padding: 1px 7px;
  border-radius: 5px;
  background: rgba(62, 124, 140, 0.26);
  border: 1px solid rgba(111, 186, 204, 0.55);
  color: #C7ECF2;
}
.iw-mult-badge {
  padding: 1px 7px;
  border-radius: 5px;
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid rgba(242, 179, 91, 0.55);
  color: #FFEBB8;
}
.iw-paper-panel .iw-chip-badge {
  background: rgba(62, 124, 140, 0.16);
  border: 1px solid ${UI_THEME.elements.frost};
  color: #1A4E5A;
}
.iw-paper-panel .iw-mult-badge {
  background: rgba(242, 179, 91, 0.28);
  border: 1px solid ${UI_THEME.inkBlack};
  color: #5C3A06;
}
.iw-approx-score {
  padding: 2px 9px;
  border-radius: 5px;
  background: ${UI_THEME.lanternWarm};
  border: 1.5px solid ${UI_THEME.inkBlack};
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
  font-weight: 800;
  color: #FFFDF8;
  background: var(--spell-bg, #4A4038);
  border: 1px solid ${UI_THEME.inkBlack};
}
/* 深色元素胶囊（烬/霜/影）内 SVG 图标反白至 #FFFDF8，精准区分 fill 与 stroke 避免雪花糊块 */
.iw-spell-badge svg .iw-el-glyph-fill {
  fill: #FFFDF8;
  stroke: rgba(26, 23, 20, 0.48);
}
.iw-spell-badge svg .iw-el-glyph-cutout {
  fill: var(--spell-bg, #C8412D);
  opacity: 0.92;
}
.iw-spell-badge svg .iw-el-glyph-stroke {
  stroke: #FFFDF8;
}
.iw-spell-badge svg .iw-el-glyph-core {
  fill: #FFFDF8;
  stroke: #FFFDF8;
}
.iw-spell-badge svg .iw-el-glyph-dot {
  fill: #FFFDF8;
  opacity: 0.95;
}
.iw-spell-badge.is-thunder-tone {
  color: #1A1510;
}
.iw-spell-badge.is-thunder-tone svg .iw-el-glyph-fill {
  fill: #1A1510;
  stroke: #1A1510;
}
.iw-spell-badge.is-thunder-tone svg .iw-el-glyph-stroke {
  stroke: #1A1510;
}
.iw-spell-effect-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  margin-left: 2px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.35;
  background: rgba(255, 253, 248, 0.2);
  color: inherit;
  font-variant-numeric: tabular-nums;
}
.iw-spell-badge.is-thunder-tone .iw-spell-effect-tag {
  background: rgba(26, 21, 16, 0.14);
}
.iw-preview-power-pill {
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.iw-preview-power-pill.is-nerf {
  background: #363438;
  border: 1px solid ${UI_THEME.inkBlack};
  color: #D5D2D8;
}
.iw-preview-power-pill.is-boost {
  background: rgba(242, 179, 91, 0.34);
  border: 1px solid #96661C;
  color: #4D3004;
}
.iw-preview-synergy-pill {
  padding: 1px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  background: #2C2111;
  border: 1px solid #C48A28;
  color: #FFE5A3;
  font-variant-numeric: tabular-nums;
}
.iw-preview-wick-pill {
  padding: 1px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  background: #FBF4E2;
  border: 1px solid #96661C;
  color: #4D3004;
  font-variant-numeric: tabular-nums;
}
.iw-preview-hint-pill {
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(242, 179, 91, 0.32);
  border: 1px solid #96661C;
  color: #4A2E04;
  font-variant-numeric: tabular-nums;
}
.iw-preview-extra-pill {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(242, 179, 91, 0.34);
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
}
.iw-preview-formation-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.35;
  white-space: nowrap;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
}
.iw-preview-formation-pill.is-detonate {
  background: linear-gradient(180deg, #1F574F 0%, #17413B 100%);
  border: 1px solid #52C4A8;
  color: #C7F2E6;
  box-shadow: 0 2px 6px rgba(26, 23, 20, 0.22), inset 0 1px 0 rgba(199, 242, 230, 0.22);
}
.iw-preview-formation-pill.is-preserve {
  background: rgba(46, 138, 132, 0.14);
  border: 1px solid #2E8A84;
  color: #1A4E48;
}
.iw-preview-risk-pill {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(62, 124, 140, 0.14);
  border: 1px solid rgba(26, 23, 20, 0.35);
  color: #214B56;
}
.iw-preview-cycle-pill {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(26, 23, 20, 0.06);
  border: 1px solid rgba(26, 23, 20, 0.34);
  color: ${UI_THEME.inkDarkMuted};
  font-variant-numeric: tabular-nums;
}
.iw-ink-trigger-badge {
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(107, 74, 138, 0.18);
  border: 1px solid ${UI_THEME.elements.shadow};
  color: #462B61;
}

/* 严守 §7：去掉整块深色底板，最多保留一条极淡的墨色托底 */
.iw-hand-stage {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 12px;
  padding: 4px 12px 6px;
  background: transparent;
  border: none;
  box-shadow: none;
  pointer-events: auto;
}
.iw-hand-stage::after {
  content: '';
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 5px;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(26, 23, 20, 0.08) 18%,
    rgba(26, 23, 20, 0.14) 50%,
    rgba(26, 23, 20, 0.08) 82%,
    transparent 100%
  );
  pointer-events: none;
  transition: opacity 150ms ease;
}

.iw-hand-cards {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 6px;
  min-height: 126px;
  min-width: 320px;
  padding: 10px 6px 2px;
  transform-origin: bottom center;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
/* 未选牌且未满手燃尽时清晰缩小下沉，释放底部斗场视野（底缘留安全边距绝不裁切）；悬停、1–9 选牌或满手预警即刻回弹至 100% */
.iw-hand-cards.is-idle-tucked {
  transform: translateY(8px) scale(0.86);
}
.iw-hand-stage.is-idle-tucked:not(:hover)::after {
  opacity: 0;
}
/* 收敛态同步收平外侧扇形落差，避免 5–9 张手牌最外侧牌角在 bottom 处溢出裁切；悬停/选牌立刻舒展回完整扇形 */
.iw-hand-stage:not(:hover) .iw-hand-cards.is-idle-tucked:not(:hover) .iw-card:not(:hover):not(.is-selected) {
  transform: perspective(420px) translateY(0px) rotate(calc(var(--fan-rot) * 0.35));
}
.iw-hand-stage:hover .iw-hand-cards.is-idle-tucked,
.iw-hand-cards.is-idle-tucked:hover {
  transform: translateY(0) scale(1);
}

/* §7 宣纸符牌牌面：#F3ECDD + 1.5px 墨线 + 细元素色带 + 大号墨色等宽点数 + 中央大图标 + 牌角小印章 */
.iw-card {
  --card-accent: ${UI_THEME.lanternWarm};
  --tilt-x: 0deg;
  --tilt-y: 0deg;
  --fan-rot: 0deg;
  --fan-y: 0px;
  position: relative;
  width: 78px;
  height: 114px;
  border-radius: 7px;
  background-color: #F3ECDD;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(170deg, #F8F3E8 0%, #F3ECDD 66%, #E9DFC9 100%);
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  box-shadow: 0 5px 12px rgba(26, 23, 20, 0.22);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 8px 6px 5px;
  transform: perspective(420px) translateY(var(--fan-y)) rotate(var(--fan-rot)) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
  transition: transform 170ms cubic-bezier(0.22, 1.45, 0.36, 1), box-shadow 150ms ease, opacity 140ms ease, border-color 140ms ease;
  user-select: none;
}
.iw-card > * {
  pointer-events: none;
}
.iw-card-ribbon {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  border-radius: 5.5px 5.5px 0 0;
  background: var(--card-accent);
  pointer-events: none;
}
.iw-card.is-tutorial-rec:not(:hover):not(.is-selected) {
  background-color: #FCF7E8;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(170deg, #FFFDF5 0%, #FAF1D8 68%, #F0E1B9 100%);
  border-color: #8A5D14;
  box-shadow: 0 7px 15px rgba(26, 23, 20, 0.24), inset 0 0 0 1px rgba(217, 167, 43, 0.58);
  transform: perspective(420px) translateY(calc(var(--fan-y) - 5px)) rotate(var(--fan-rot)) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
}
.iw-card.is-tutorial-hold:not(:hover):not(.is-selected) {
  border-color: #3D6660;
}
.iw-card.is-build-rec:not(:hover):not(.is-selected) {
  background-color: #FAF3E2;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(170deg, #FCF8EC 0%, #F7EDD2 68%, #EEE0B8 100%);
  border-color: #A8771E;
  box-shadow: 0 6px 14px rgba(26, 23, 20, 0.24), 0 0 8px rgba(217, 167, 43, 0.32), inset 0 0 0 1px rgba(217, 167, 43, 0.48);
  transform: perspective(420px) translateY(calc(var(--fan-y) - 3px)) rotate(var(--fan-rot)) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
}
.iw-card:hover {
  transform: perspective(420px) translateY(-10px) scale(1.04) rotate(0deg) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
  box-shadow: 0 10px 18px rgba(26, 23, 20, 0.26), 0 0 0 1.5px ${UI_THEME.lanternWarm};
  z-index: 6;
}
.iw-card.is-selected {
  transform: perspective(420px) translateY(-16px) scale(1.05) rotate(0deg) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
  border: 2px solid ${UI_THEME.lanternWarm};
  box-shadow: 0 12px 20px rgba(26, 23, 20, 0.28), 0 0 0 1px ${UI_THEME.lanternWarm}, 0 0 12px rgba(242, 179, 91, 0.55);
  z-index: 8;
}
.iw-card.is-role-discard_plain {
  opacity: 0.72;
  border-style: dashed;
  border-color: ${UI_THEME.inkBlack};
}
.iw-card.is-role-discard_ink_seal {
  border-color: ${UI_THEME.elements.shadow};
  box-shadow: 0 12px 18px rgba(26, 23, 20, 0.24), 0 0 10px rgba(107, 74, 138, 0.45);
}
.iw-card.is-burning-soon {
  animation: iw-burn-shake 0.75s ease-in-out infinite;
}
.iw-card.is-tutorial-rec.is-burning-soon:not(:hover):not(.is-selected) {
  animation: iw-burn-shake-rec 0.75s ease-in-out infinite;
}
.iw-card.is-build-rec.is-burning-soon:not(:hover):not(.is-selected) {
  animation: iw-burn-shake-build-rec 0.75s ease-in-out infinite;
}
.iw-card.is-burning-soon:hover,
.iw-card.is-burning-soon.is-selected {
  animation: none;
}

.iw-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
.iw-card-rank {
  font-size: 22px;
  font-weight: 900;
  line-height: 1;
  color: ${UI_THEME.inkBlack};
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}
/* 蜡封传统牌角小印章 */
.iw-card-seal {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 900;
  line-height: 1.1;
  background: rgba(243, 236, 221, 0.94);
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  box-shadow: inset 0 0 0 0.5px rgba(26, 23, 20, 0.22);
}
.iw-card-seal.is-seal-gold_wax {
  background: #F9E6B2;
  color: #4D3204;
}
.iw-card-seal.is-seal-cinnabar {
  background: ${UI_THEME.elements.ember};
  color: #FFF9EE;
}
.iw-card-seal.is-seal-glaze {
  background: #D9EFF3;
  color: #174550;
}
.iw-card-seal.is-seal-ink_seal {
  background: #2B2430;
  color: #EFE4FA;
}
.iw-card-tutorial-pip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 900;
  line-height: 1.15;
  background: #2A1F0E;
  border: 1px solid #C6922B;
  color: #FFE8AC;
  letter-spacing: 0.02em;
}
.iw-card-tutorial-pip.is-hold {
  background: #E4ECE9;
  border-color: #3D6660;
  color: #1E443E;
}
.iw-card-build-pip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 900;
  line-height: 1.15;
  background: #2A2012;
  border: 1px solid #C6922B;
  color: #F6DC9E;
  letter-spacing: 0.02em;
}
.iw-card-build-pip.is-hold {
  background: #E4ECE9;
  border-color: #3D6660;
  color: #1E443E;
}
.iw-card.is-build-hold:not(.is-selected) {
  box-shadow: 0 4px 12px rgba(35, 73, 66, 0.24), inset 0 0 0 1px rgba(61, 102, 96, 0.36);
}

.iw-card-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  margin-top: -2px;
}
.iw-card-el-name {
  font-size: 10px;
  font-weight: 800;
  color: #4A4036;
  line-height: 1;
}
.iw-card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.iw-card-hotkey {
  width: 16px;
  height: 16px;
  border-radius: 3.5px;
  background: ${UI_THEME.inkBlack};
  color: #F3ECDD;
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
  background: rgba(26, 23, 20, 0.12);
  color: #362C24;
}
.iw-card-role-tag.is-scoring {
  background: var(--card-accent);
  color: #FFFDF8;
}
.iw-card-role-tag.is-scoring.is-thunder-tone {
  color: #1A1510;
}
.iw-card-role-tag.is-ink-burst {
  background: ${UI_THEME.elements.shadow};
  color: #F7EBFF;
}

.iw-burn-gauge {
  position: absolute;
  top: -22px;
  left: 2px;
  right: 2px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  pointer-events: none;
}
.iw-card.is-selected .iw-burn-gauge {
  top: auto;
  bottom: -18px;
  left: 2px;
  right: 2px;
  z-index: 4;
}
.iw-burn-label {
  font-size: 9px;
  font-weight: 900;
  text-align: center;
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(243, 236, 221, 0.94);
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  white-space: nowrap;
}
.iw-burn-label.is-ink-seal {
  background: #EFE4FA;
  border-color: ${UI_THEME.elements.shadow};
  color: #462B61;
}
.iw-burn-track {
  height: 4px;
  border-radius: 2px;
  background: rgba(243, 236, 221, 0.92);
  border: 1px solid ${UI_THEME.inkBlack};
  overflow: hidden;
}
.iw-burn-fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: linear-gradient(90deg, ${UI_THEME.lanternWarm}, ${UI_THEME.elements.thunder});
}
.iw-burn-fill.is-ink-seal {
  background: linear-gradient(90deg, ${UI_THEME.elements.shadow}, #A580C7);
}

/* --------------------- Hand Side Controls (轻盈宣纸墨线) --------------------- */
.iw-hand-controls {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 152px;
  transition: opacity 150ms ease;
}
.iw-cast-btn {
  position: relative;
  overflow: hidden;
  pointer-events: auto;
  cursor: pointer;
  border: 1.5px solid ${UI_THEME.inkBlack};
  border-radius: 7px;
  padding: 8px 7px;
  background: linear-gradient(180deg, #F8E0A8 0%, ${UI_THEME.lanternWarm} 100%);
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.05em;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  box-shadow: 0 4px 10px rgba(26, 23, 20, 0.2);
  transition: transform 120ms ease, filter 120ms ease, opacity 120ms ease;
}
.iw-cast-btn:hover:not(:disabled) {
  filter: brightness(1.04);
  transform: translateY(-1px);
}
.iw-cast-btn > span:not(.iw-cast-cd-overlay) {
  position: relative;
  z-index: 2;
}
.iw-cast-btn:disabled {
  cursor: not-allowed;
  opacity: 0.88;
  background: rgba(243, 236, 221, 0.94);
  border-color: rgba(26, 23, 20, 0.56);
  color: ${UI_THEME.inkBlack};
  box-shadow: none;
}
.iw-cast-btn.is-need-select,
.iw-cast-btn.is-need-select-alt {
  border-color: ${UI_THEME.lanternWarm};
  background: linear-gradient(180deg, #FBF0D2 0%, #EFE0B8 100%);
  box-shadow: 0 0 0 2px rgba(242, 179, 91, 0.42);
}
.iw-cast-btn.is-need-select {
  animation: iw-cast-nudge-a 0.26s ease-out;
}
.iw-cast-btn.is-need-select-alt {
  animation: iw-cast-nudge-b 0.26s ease-out;
}
@keyframes iw-cast-nudge-a {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-3px); }
  65% { transform: translateX(3px); }
}
@keyframes iw-cast-nudge-b {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-3px); }
  65% { transform: translateX(3px); }
}
@media (prefers-reduced-motion: reduce) {
  .iw-cast-btn.is-need-select,
  .iw-cast-btn.is-need-select-alt {
    animation: none;
  }
}
.iw-cast-btn-sub {
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
  color: #4F3710;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.iw-cast-cd-overlay {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: rgba(242, 179, 91, 0.26);
  transform-origin: left center;
  pointer-events: none;
}

.iw-draw-bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 4px 7px;
  border-radius: 6px;
  background: rgba(243, 236, 221, 0.88);
  border: 1px solid rgba(26, 23, 20, 0.32);
}
.iw-draw-meta {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  font-weight: 700;
  color: ${UI_THEME.inkDarkMuted};
  font-variant-numeric: tabular-nums;
}
.iw-draw-track {
  height: 5px;
  border-radius: 3px;
  background: rgba(26, 23, 20, 0.14);
  overflow: hidden;
}
.iw-draw-fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: linear-gradient(90deg, ${UI_THEME.inkBlack}, ${UI_THEME.lanternWarm});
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
  width: min(1240px, 96%);
  height: min(760px, 92%);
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
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 7px 5px 10px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.16);
  font-size: 12px;
}
.iw-sb-card-editor::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: var(--c-accent, ${UI_THEME.lanternWarm});
  pointer-events: none;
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
.iw-sb-field.is-muted {
  opacity: 0.48;
}
.iw-sb-field-thunder {
  flex-wrap: wrap;
  gap: 4px 6px;
}
.iw-sb-field-label-group {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.iw-sb-ctx-auto {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 3px;
  background: rgba(46, 138, 132, 0.24);
  border: 1px solid rgba(143, 212, 203, 0.5);
  color: #8FD4CB;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.iw-sb-ctx-auto.is-overridden {
  background: rgba(201, 164, 92, 0.14);
  border-color: rgba(201, 164, 92, 0.36);
  color: #BDB19B;
}
.iw-sb-field-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}
.iw-sb-ctx-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10.5px;
  color: #C9BFA9;
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}
.iw-sb-ctx-toggle input[type="checkbox"] {
  margin: 0;
  accent-color: #C9A45C;
  cursor: pointer;
}
.iw-sb-input.is-auto {
  opacity: 0.65;
}
.iw-sb-catalog-filters {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex-shrink: 0;
}
.iw-sb-wick-catalog {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: max-content;
  align-content: start;
  flex: 1 1 0;
  min-height: 180px;
  gap: 6px;
  overflow-y: auto;
  padding-right: 4px;
}
.iw-sb-catalog-empty {
  grid-column: 1 / -1;
  padding: 12px 10px;
  border-radius: 6px;
  text-align: center;
  font-size: 11px;
  color: ${UI_THEME.inkMuted};
  background: rgba(21, 18, 14, 0.55);
  border: 1px dashed rgba(233, 225, 207, 0.2);
}
.iw-sb-wick-item {
  position: relative;
  overflow: hidden;
  cursor: pointer;
  text-align: left;
  min-height: 44px;
  padding: 6px 8px 6px 11px;
  border-radius: 6px;
  background: rgba(21, 18, 14, 0.85);
  border: 1px solid rgba(233, 225, 207, 0.2);
  color: ${UI_THEME.xuanPaper};
  font-family: inherit;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.iw-sb-wick-item::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: var(--w-accent, ${UI_THEME.miscColor});
  pointer-events: none;
}
.iw-sb-wick-item:hover {
  border-color: ${UI_THEME.lanternWarm};
}
.iw-sb-wick-item-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 700;
}
.iw-sb-wick-tag {
  font-size: 10px;
  font-weight: 600;
  color: #B8AC97;
  flex-shrink: 0;
}
.iw-sb-wick-tag.is-exclusive {
  padding: 1px 5px;
  border-radius: 3px;
  color: #8FD4CB;
  background: rgba(46, 138, 132, 0.2);
  border: 1px solid rgba(114, 198, 190, 0.45);
}
.iw-sb-wick-item-eff {
  font-size: 10px;
  color: ${UI_THEME.inkMuted};
}
.iw-sb-equipped-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  flex-shrink: 0;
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
  flex-shrink: 0;
  padding: 9px 11px;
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
  font-size: 16px;
  font-weight: 900;
  line-height: 1.25;
}
.iw-sb-summary-line {
  font-size: 12px;
  line-height: 1.35;
}
.iw-sb-summary-formation {
  font-size: 11px;
  font-weight: 700;
  line-height: 1.35;
  color: #165954;
  padding: 3px 6px;
  border-radius: 4px;
  background: rgba(46, 138, 132, 0.12);
  border-left: 3px solid #2A7E77;
}
.iw-sb-summary-boss {
  font-size: 11px;
  font-weight: 700;
  line-height: 1.35;
  color: #6E4713;
  padding: 3px 6px;
  border-radius: 4px;
  background: rgba(182, 130, 52, 0.14);
  border-left: 3px solid #9B6A21;
}
.iw-sb-summary-boss.is-capped {
  color: #5C3409;
  background: rgba(206, 148, 56, 0.22);
  border-left-color: #7D4E10;
}
.iw-sb-summary-meta {
  font-size: 11px;
  color: #473D34;
  line-height: 1.3;
}
.iw-sb-compare-card {
  flex-shrink: 0;
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(21, 18, 14, 0.9);
  border: 1.5px solid rgba(201, 164, 92, 0.45);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.iw-sb-compare-card.is-strong {
  background: linear-gradient(180deg, rgba(24, 56, 53, 0.78), rgba(18, 34, 33, 0.92));
  border-color: rgba(143, 212, 203, 0.62);
}
.iw-sb-compare-card.is-moderate {
  background: linear-gradient(180deg, rgba(48, 38, 22, 0.78), rgba(26, 21, 15, 0.92));
  border-color: rgba(246, 203, 122, 0.58);
}
.iw-sb-compare-card.is-weak {
  background: linear-gradient(180deg, rgba(44, 34, 21, 0.72), rgba(24, 20, 15, 0.92));
  border-color: rgba(155, 106, 33, 0.58);
}
.iw-sb-compare-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-sb-compare-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.iw-sb-compare-ratio {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.03em;
  background: rgba(201, 164, 92, 0.22);
  border: 1px solid rgba(201, 164, 92, 0.55);
  color: #F6CB7A;
  white-space: nowrap;
}
.iw-sb-compare-card.is-strong .iw-sb-compare-ratio {
  background: rgba(46, 138, 132, 0.32);
  border-color: rgba(143, 212, 203, 0.68);
  color: #8FD4CB;
}
.iw-sb-compare-card.is-weak .iw-sb-compare-ratio {
  background: rgba(155, 106, 33, 0.28);
  border-color: rgba(214, 162, 73, 0.55);
  color: #E9C483;
}
.iw-sb-compare-headline {
  font-size: 11.5px;
  font-weight: 700;
  color: ${UI_THEME.xuanPaper};
  line-height: 1.25;
}
.iw-sb-compare-reason {
  font-size: 10.5px;
  color: #D5CBB7;
  line-height: 1.3;
}
.iw-sb-mash-toggle {
  flex-shrink: 0;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 5px;
  border: 1px solid rgba(201, 164, 92, 0.58);
  background: rgba(233, 225, 207, 0.12);
  color: #F6CB7A;
  font-family: inherit;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-sb-mash-toggle:hover {
  background: rgba(246, 203, 122, 0.22);
  border-color: #F6CB7A;
}
.iw-sb-mash-toggle.is-restore {
  background: rgba(46, 138, 132, 0.3);
  border-color: #8FD4CB;
  color: #E9F7F5;
}
.iw-sb-mash-toggle.is-restore:hover {
  background: rgba(46, 138, 132, 0.44);
}
.iw-sb-matrix {
  flex-shrink: 0;
  padding: 6px 8px;
  border-radius: 7px;
  background: rgba(21, 18, 14, 0.84);
  border: 1px solid rgba(233, 225, 207, 0.2);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.iw-sb-matrix-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-sb-matrix-title {
  font-size: 11px;
  font-weight: 800;
  color: #F6CB7A;
  letter-spacing: 0.03em;
  white-space: nowrap;
}
.iw-sb-matrix-hint {
  font-size: 9.5px;
  color: ${UI_THEME.inkMuted};
  white-space: nowrap;
}
.iw-sb-matrix-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.iw-sb-matrix-row {
  width: 100%;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 3.5px 6px;
  border-radius: 5px;
  border: 1px solid rgba(233, 225, 207, 0.14);
  background: rgba(233, 225, 207, 0.04);
  color: ${UI_THEME.xuanPaper};
  font-family: inherit;
  font-size: 10.5px;
  line-height: 1.2;
  text-align: left;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-sb-matrix-row:hover {
  background: rgba(233, 225, 207, 0.11);
  border-color: rgba(201, 164, 92, 0.52);
}
.iw-sb-matrix-row.is-best {
  background: rgba(46, 138, 132, 0.18);
  border-color: rgba(143, 212, 203, 0.56);
}
.iw-sb-matrix-row.is-mash {
  background: rgba(155, 106, 33, 0.12);
  border-color: rgba(155, 106, 33, 0.36);
}
.iw-sb-matrix-row.is-current {
  border-color: #F6CB7A;
  box-shadow: inset 2px 0 0 #F6CB7A;
  background: rgba(201, 164, 92, 0.16);
}
.iw-sb-matrix-row.is-best.is-current {
  border-color: #8FD4CB;
  box-shadow: inset 2px 0 0 #8FD4CB;
  background: rgba(46, 138, 132, 0.28);
}
.iw-sb-matrix-top {
  width: 100%;
  display: grid;
  grid-template-columns: 110px minmax(34px, 1fr) 122px;
  align-items: center;
  gap: 4px;
}
.iw-sb-matrix-label {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  min-width: 0;
  white-space: nowrap;
}
.iw-sb-matrix-name {
  font-weight: 700;
  color: ${UI_THEME.xuanPaper};
}
.iw-sb-matrix-tag {
  padding: 0 3px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 800;
  line-height: 1.3;
  white-space: nowrap;
}
.iw-sb-matrix-tag.is-best {
  background: rgba(46, 138, 132, 0.34);
  border: 1px solid rgba(143, 212, 203, 0.6);
  color: #8FD4CB;
}
.iw-sb-matrix-tag.is-mash {
  background: rgba(155, 106, 33, 0.28);
  border: 1px solid rgba(214, 162, 73, 0.48);
  color: #E2BE80;
}
.iw-sb-matrix-tag.is-fusion {
  background: rgba(201, 164, 92, 0.24);
  border: 1px solid rgba(246, 203, 122, 0.52);
  color: #F6CB7A;
}
.iw-sb-matrix-bar-track {
  position: relative;
  display: block;
  height: 7px;
  border-radius: 999px;
  background: rgba(233, 225, 207, 0.11);
}
.iw-sb-matrix-bar-stem {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  display: block;
  border-radius: 999px 0 0 999px;
  background: rgba(201, 164, 92, 0.24);
  transition: width 160ms ease-out;
}
.iw-sb-matrix-row.is-best .iw-sb-matrix-bar-stem {
  background: rgba(46, 138, 132, 0.34);
}
.iw-sb-matrix-row.is-mash .iw-sb-matrix-bar-stem {
  background: rgba(155, 106, 33, 0.26);
}
.iw-sb-matrix-bar-range {
  position: absolute;
  top: 0;
  bottom: 0;
  display: block;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(201, 164, 92, 0.62), rgba(246, 203, 122, 0.92));
  transition: left 160ms ease-out, width 160ms ease-out;
}
.iw-sb-matrix-row.is-best .iw-sb-matrix-bar-range {
  background: linear-gradient(90deg, rgba(46, 138, 132, 0.68), rgba(143, 212, 203, 0.96));
}
.iw-sb-matrix-row.is-mash .iw-sb-matrix-bar-range {
  background: linear-gradient(90deg, rgba(125, 86, 27, 0.72), rgba(184, 135, 59, 0.92));
}
.iw-sb-matrix-bar-mean {
  position: absolute;
  top: -1.5px;
  bottom: -1.5px;
  width: 2.5px;
  display: block;
  border-radius: 2px;
  transform: translateX(-50%);
  background: ${UI_THEME.xuanPaper};
  box-shadow: 0 0 0 1px rgba(21, 18, 14, 0.85);
  transition: left 160ms ease-out;
}
.iw-sb-matrix-row.is-best .iw-sb-matrix-bar-mean {
  background: #E9F7F5;
}
.iw-sb-matrix-metrics {
  width: 100%;
  display: inline-flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 3.5px;
  white-space: nowrap;
}
.iw-sb-matrix-dmg {
  font-size: 10px;
  font-weight: 800;
  color: ${UI_THEME.xuanPaper};
}
.iw-sb-matrix-ratio {
  font-size: 9.5px;
  font-weight: 700;
  color: #C9A45C;
}
.iw-sb-matrix-row.is-best .iw-sb-matrix-ratio {
  color: #8FD4CB;
}
.iw-sb-matrix-row.is-mash .iw-sb-matrix-ratio {
  color: #B8AC97;
}
.iw-sb-matrix-stats {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 9.5px;
  line-height: 1.15;
  color: #BDB19B;
  white-space: nowrap;
}
.iw-sb-matrix-range-text {
  color: #DDD2BC;
  font-weight: 600;
}
.iw-sb-matrix-row.is-best .iw-sb-matrix-range-text {
  color: #BFE8E2;
}
.iw-sb-matrix-var-text {
  color: #A89C87;
}
.iw-sb-matrix-row.is-best .iw-sb-matrix-var-text {
  color: #8FD4CB;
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
.iw-sb-log-table td:nth-child(1),
.iw-sb-log-table td:nth-child(2),
.iw-sb-log-table td:nth-child(5) {
  white-space: nowrap;
}
.iw-sb-log-table th {
  color: ${UI_THEME.lanternWarm};
  font-weight: 700;
  position: sticky;
  top: 0;
  background: #1B1713;
}
.iw-sb-play-btn {
  flex-shrink: 0;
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
  padding: 10px 14px;
  gap: 7px;
  pointer-events: auto;
  z-index: 40;
}

.iw-shop-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 11px;
  flex-wrap: nowrap;
  min-width: 0;
}

.iw-shop-title-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-shrink: 0;
}
.iw-shop-title {
  font-size: 16.5px;
  font-weight: 900;
  letter-spacing: 0.05em;
  color: ${UI_THEME.xuanPaper};
  white-space: nowrap;
  flex-shrink: 0;
}
.iw-shop-topbar .iw-walker-chip,
.iw-shop-topbar .iw-shop-fullhp-pill,
.iw-shop-topbar .iw-tip-pill,
.iw-shop-topbar .iw-boss-tag,
.iw-shop-topbar .iw-lamp-tier-pill,
.iw-shop-topbar .iw-ink-balance,
.iw-shop-topbar .iw-interest-pill,
.iw-shop-topbar .iw-shop-codex-btn,
.iw-shop-topbar .iw-shop-settings-btn,
.iw-shop-topbar .iw-shop-next-btn {
  white-space: nowrap;
  flex-shrink: 0;
}
.iw-shop-topbar .iw-walker-chip {
  padding: 2px 6px;
  font-size: 12px;
}
.iw-shop-topbar .iw-shop-fullhp-pill,
.iw-shop-topbar .iw-tip-pill {
  padding: 2px 6px;
  font-size: 10.5px;
}
.iw-shop-topbar .iw-boss-tag {
  padding: 2px 6px;
  font-size: 10px;
}
.iw-lamp-tier-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.03em;
  background: rgba(233, 225, 207, 0.14);
  border: 1px solid rgba(242, 179, 91, 0.48);
  color: #F2D79A;
  cursor: help;
}
.iw-lamp-tier-pill.is-high {
  background: rgba(71, 40, 64, 0.72);
  border-color: #B48EB0;
  color: #F6E6F2;
}
.iw-shop-econ-cluster {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.iw-shop-topbar .iw-ink-balance {
  font-size: 14.5px;
  gap: 4px;
}
.iw-shop-topbar .iw-interest-pill {
  padding: 2px 6px;
  font-size: 11px;
}
.iw-shop-topbar .iw-ink-balance.is-preview-spend {
  color: #F4DCAC;
}
.iw-shop-topbar .iw-ink-balance.is-preview-gain {
  color: #C7EFE8;
}
.iw-shop-topbar .iw-interest-pill.is-econ-drop {
  background: rgba(217, 167, 43, 0.24);
  border-color: rgba(242, 179, 91, 0.9);
  color: #FFF0C4;
  font-weight: 900;
}
.iw-shop-topbar .iw-interest-pill.is-econ-boss-eve {
  background: rgba(233, 225, 207, 0.14);
  border-color: rgba(233, 225, 207, 0.44);
  color: #EFE6D4;
  font-weight: 700;
}
.iw-shop-topbar .iw-interest-pill.is-econ-gain {
  background: rgba(61, 102, 96, 0.34);
  border-color: rgba(114, 175, 165, 0.85);
  color: #E2F8F3;
  font-weight: 900;
}
.iw-shop-topbar .iw-interest-pill.is-econ-keep {
  background: rgba(61, 102, 96, 0.2);
  border-color: rgba(114, 175, 165, 0.55);
  color: #D2EDE7;
}
.iw-shop-topbar .iw-interest-pill.is-econ-final {
  background: rgba(233, 225, 207, 0.12);
  border-color: rgba(233, 225, 207, 0.38);
  color: #ECE3D0;
}
.iw-shop-codex-btn,
.iw-shop-settings-btn {
  padding: 4px 8px;
  font-size: 11.5px;
}
.iw-shop-next-btn {
  cursor: pointer;
  padding: 6px 12px;
  border-radius: 7px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CB7A, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.04em;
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
.iw-shop-next-btn.is-guide-ready:not(:disabled) {
  box-shadow: 0 0 0 2px #F8D891, 0 4px 12px rgba(242, 179, 91, 0.34);
}

.iw-shop-guide-strip {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 5px 11px;
  min-height: 32px;
  background: #FBF4E2;
  border-color: #96661C;
  box-shadow: 0 3px 10px rgba(15, 12, 9, 0.28);
}
.iw-shop-guide-strip.is-ready {
  background: #EDF3E8;
  border-color: #365C47;
}
.iw-shop-guide-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.iw-shop-guide-mechanics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding-top: 4px;
  border-top: 1px dashed rgba(150, 102, 28, 0.34);
}
.iw-shop-guide-strip.is-ready .iw-shop-guide-mechanics {
  border-top-color: rgba(54, 92, 71, 0.34);
}
.iw-shop-guide-mech {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(26, 23, 20, 0.055);
  border: 1px solid rgba(150, 102, 28, 0.24);
  cursor: help;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.iw-shop-guide-mech:hover,
.iw-shop-guide-mech:focus-visible {
  outline: none;
  background: rgba(242, 179, 91, 0.24);
  border-color: #96661C;
}
.iw-shop-guide-mech-tag {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 3px;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.02em;
}
.iw-shop-guide-mech-text {
  min-width: 0;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.28;
  color: #362C22;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-interest-pill.is-guide-spotlight,
.iw-weapon-slots.is-guide-spotlight,
.iw-shop-reroll-btn.is-guide-spotlight {
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 2px rgba(242, 179, 91, 0.85), 0 0 12px rgba(242, 179, 91, 0.36);
}
.iw-weapon-slots.is-guide-spotlight {
  border-radius: 6px;
}
.iw-shop-guide-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.iw-shop-guide-badge {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 4px;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
}
.iw-shop-guide-strip.is-ready .iw-shop-guide-badge {
  background: #234D38;
  color: #EFF7EC;
}
.iw-shop-guide-hint {
  font-size: 12px;
  font-weight: 800;
  line-height: 1.35;
  color: ${UI_THEME.inkDarkText};
  white-space: normal;
}
.iw-shop-guide-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}
.iw-shop-guide-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 800;
  background: rgba(26, 23, 20, 0.08);
  border: 1px solid rgba(26, 23, 20, 0.34);
  color: #4A4036;
  white-space: nowrap;
}
.iw-shop-guide-pill.is-done {
  background: rgba(45, 102, 74, 0.16);
  border-color: #2D664A;
  color: #1E4B35;
}
.iw-shop-guide-dismiss {
  cursor: pointer;
  margin-left: 3px;
  padding: 1px 7px;
  border-radius: 4px;
  border: 1px solid rgba(26, 23, 20, 0.34);
  background: rgba(26, 23, 20, 0.06);
  color: #4A4036;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 800;
}
.iw-shop-guide-dismiss:hover {
  background: rgba(26, 23, 20, 0.14);
  color: ${UI_THEME.inkBlack};
}
.iw-shelf-card.is-guide-rec {
  border-color: #D9A72B;
  box-shadow: inset 0 0 0 1px rgba(242, 179, 91, 0.42), 0 4px 10px rgba(15, 12, 9, 0.25);
}
.iw-shelf-guide-pill {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 900;
  background: #2A1F0E;
  border: 1px solid #C6922B;
  color: #FFE8AC;
  white-space: nowrap;
}

.iw-boss-readiness-strip {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  padding: 5px 11px;
  background: #FBF4E2;
  border-color: #96661C;
  box-shadow: 0 3px 10px rgba(15, 12, 9, 0.24);
  cursor: help;
}
.iw-boss-readiness-strip.is-abundant {
  background: #EAF4EE;
  border-color: #2E8B7A;
}
.iw-boss-readiness-strip.is-viable {
  background: #FBF4E2;
  border-color: #96661C;
}
.iw-boss-readiness-strip.is-tight {
  background: #F6EFE2;
  border-color: #8A602C;
}
.iw-boss-readiness-strip.is-underpowered {
  background: #F1EBF0;
  border-color: #5E3E56;
}
.iw-boss-ready-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}
.iw-boss-ready-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.iw-boss-ready-badge {
  flex-shrink: 0;
  padding: 1px 8px;
  border-radius: 4px;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.iw-boss-readiness-strip.is-abundant .iw-boss-ready-badge {
  background: #1B5E4E;
  color: #F2FBF6;
}
.iw-boss-readiness-strip.is-tight .iw-boss-ready-badge {
  background: #5B3E1C;
  color: #FBF0D9;
}
.iw-boss-readiness-strip.is-underpowered .iw-boss-ready-badge {
  background: #452A3F;
  color: #F7ECF4;
}
.iw-boss-ready-summary {
  min-width: 0;
  font-size: 11.5px;
  font-weight: 800;
  line-height: 1.3;
  color: ${UI_THEME.inkDarkText};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.iw-boss-ready-pills {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}
.iw-boss-ready-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 800;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  background: rgba(26, 23, 20, 0.08);
  border: 1px solid rgba(26, 23, 20, 0.3);
  color: #362C22;
}
.iw-boss-readiness-strip.is-abundant .iw-boss-ready-pill.is-offense {
  background: rgba(46, 139, 122, 0.16);
  border-color: #2E8B7A;
  color: #164C41;
}
.iw-boss-ready-pill.is-defense.is-caution {
  background: rgba(94, 62, 86, 0.13);
  border-color: #5E3E56;
  color: #452A3F;
}
.iw-boss-ready-advice-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 3px;
  border-top: 1px dashed rgba(94, 72, 46, 0.28);
  min-width: 0;
}
.iw-boss-readiness-strip.is-abundant .iw-boss-ready-advice-row {
  border-top-color: rgba(46, 139, 122, 0.3);
}
.iw-boss-readiness-strip.is-underpowered .iw-boss-ready-advice-row {
  border-top-color: rgba(94, 62, 86, 0.3);
}
.iw-boss-ready-advice-tag {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  background: rgba(26, 23, 20, 0.1);
  border: 1px solid rgba(26, 23, 20, 0.22);
  color: #362C22;
  font-size: 10px;
  font-weight: 800;
  white-space: nowrap;
}
.iw-boss-ready-advice-text {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.28;
  color: #3E3328;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-boss-ready-hint {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 700;
  color: #6B5D4D;
  white-space: nowrap;
}
.iw-boss-readiness-strip.is-preview-active {
  box-shadow: inset 0 0 0 1px rgba(46, 139, 122, 0.28), 0 3px 10px rgba(15, 12, 9, 0.28);
}
.iw-boss-readiness-strip.is-preview-neutral {
  box-shadow: inset 0 0 0 1px rgba(94, 72, 46, 0.28), 0 3px 10px rgba(15, 12, 9, 0.28);
}
.iw-boss-readiness-strip.is-preview-downgrade {
  box-shadow: inset 0 0 0 1px rgba(94, 62, 86, 0.34), 0 3px 10px rgba(15, 12, 9, 0.28);
}
.iw-boss-readiness-strip.is-preview-active .iw-boss-ready-advice-tag {
  background: ${UI_THEME.inkBlack};
  border-color: ${UI_THEME.inkBlack};
  color: #F6DC9E;
}
.iw-boss-ready-pill.is-delta-up {
  background: rgba(46, 139, 122, 0.18);
  border-color: #2E8B7A;
  color: #164C41;
}
.iw-boss-ready-pill.is-delta-down {
  background: rgba(94, 62, 86, 0.15);
  border-color: #5E3E56;
  color: #452A3F;
}

.iw-shop-columns {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(340px, 1.15fr) minmax(320px, 1fr) minmax(350px, 1.05fr);
  gap: 10px;
}

.iw-shop-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 7px 9px;
  gap: 5px;
}
.iw-shop-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 3px;
}
.iw-shop-col-title {
  font-size: 14px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  letter-spacing: 0.06em;
}
.iw-shop-phase-pill {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(233, 225, 207, 0.09);
  border: 1px solid rgba(233, 225, 207, 0.22);
  color: #D8CEBC;
  white-space: nowrap;
}
.iw-shop-phase-pill.is-mid {
  background: rgba(154, 107, 184, 0.2);
  border-color: rgba(154, 107, 184, 0.48);
  color: #E7D6F5;
}
.iw-shop-phase-pill.is-late {
  background: rgba(242, 179, 91, 0.2);
  border-color: rgba(242, 179, 91, 0.56);
  color: #FFF0CC;
}
.iw-shop-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 2px;
}
#ui-root:has(.iw-onboarding-slip.is-shop.is-visible:not(.is-shop-docked)) .iw-shop-scroll {
  padding-bottom: 84px;
}

/* Left Column: 8-slot Shelf Grid (720p 4×2 one-screen fit) */
.iw-shelf-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}
.iw-shelf-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 2px;
  padding: 5px 7px 5px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.2);
  transition: border-color 130ms ease, background 130ms ease, transform 130ms ease;
}
.iw-shelf-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2.5px;
  background: var(--shelf-accent, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-shelf-card:hover:not(.is-sold) {
  background: rgba(233, 225, 207, 0.09);
  border-color: rgba(242, 179, 91, 0.55);
}
.iw-shelf-card.is-synergy-match:not(.is-legendary):not(.is-sold) {
  border-color: rgba(242, 179, 91, 0.42);
}
.iw-shelf-card.is-legendary {
  border-color: rgba(242, 179, 91, 0.72);
  background: rgba(242, 179, 91, 0.09);
  box-shadow: inset 0 0 0 1px rgba(242, 179, 91, 0.25);
}
.iw-shelf-card.is-legendary:hover:not(.is-sold) {
  border-color: rgba(242, 179, 91, 0.9);
  background: rgba(242, 179, 91, 0.14);
}
.iw-shelf-card.is-locked {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.08);
}
.iw-shelf-card.is-sold {
  opacity: 1;
  background: rgba(21, 18, 14, 0.62);
  border-color: rgba(233, 225, 207, 0.13);
}
.iw-shelf-card.is-sold::before {
  opacity: 0.35;
}
.iw-shelf-card.is-sold .iw-shelf-body {
  opacity: 0.48;
}
.iw-shelf-card.is-sold .iw-shelf-buy-btn:disabled {
  opacity: 0.88;
  border-color: rgba(233, 225, 207, 0.24);
  background: rgba(233, 225, 207, 0.08);
  color: #C4B8A2;
}
.iw-shelf-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.iw-shelf-name {
  font-size: 12.5px;
  font-weight: 800;
  line-height: 1.2;
  color: ${UI_THEME.xuanPaper};
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.iw-shelf-cat {
  font-size: 9.5px;
  padding: 0.5px 4px;
  border-radius: 3px;
  background: rgba(233, 225, 207, 0.12);
  color: #D8CEBC;
  white-space: nowrap;
}
.iw-shelf-sub {
  font-size: 10px;
  line-height: 1.2;
  color: ${UI_THEME.inkMuted};
}
.iw-shelf-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  align-items: center;
}
.iw-shelf-tag {
  font-size: 9.5px;
  line-height: 1.2;
  padding: 0.5px 4px;
  border-radius: 3px;
  border: 1px solid transparent;
  background: rgba(233, 225, 207, 0.1);
  color: #D8CEBC;
}
.iw-shelf-tag.is-matched {
  background: rgba(242, 179, 91, 0.22);
  border: 1px solid rgba(242, 179, 91, 0.55);
  color: #FFF2CC;
  font-weight: 700;
}
.iw-shelf-tag.is-conflict {
  background: rgba(217, 167, 43, 0.22);
  border: 1px solid rgba(217, 167, 43, 0.65);
  color: #F7DFA0;
  font-weight: 700;
}
.iw-shelf-owned-pill {
  font-size: 9.5px;
  line-height: 1.2;
  padding: 0.5px 4px;
  border-radius: 3px;
  border: 1px solid transparent;
  background: rgba(62, 124, 140, 0.22);
  color: #CBEAF0;
  font-variant-numeric: tabular-nums;
}
.iw-shelf-owned-pill.is-unique {
  background: rgba(242, 179, 91, 0.18);
  border: 1px solid rgba(242, 179, 91, 0.52);
  color: #FFEBB8;
  font-weight: 700;
}
.iw-shelf-effect {
  font-size: 10.5px;
  line-height: 1.24;
  color: #E7DEC9;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.iw-shelf-merge-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0.5px 5px;
  border-radius: 3px;
  font-size: 9.5px;
  line-height: 1.2;
  font-weight: 800;
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid ${UI_THEME.lanternWarm};
  color: #FFF2CC;
}
.iw-shelf-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 2.5px;
  font-size: 9.5px;
  line-height: 1.2;
}
.iw-stat-pro {
  padding: 0.5px 4px;
  border-radius: 3px;
  background: rgba(62, 124, 140, 0.26);
  color: #C9EDF3;
}
.iw-stat-con {
  padding: 0.5px 4px;
  border-radius: 3px;
  background: rgba(182, 82, 66, 0.18);
  color: #E8BDB5;
}
.iw-shelf-actions {
  display: flex;
  gap: 4px;
  margin-top: 1px;
}
.iw-shelf-buy-btn {
  flex: 1;
  cursor: pointer;
  padding: 3.5px 6px;
  border-radius: 5px;
  border: 1px solid rgba(242, 179, 91, 0.6);
  background: rgba(242, 179, 91, 0.2);
  color: #FFF4D6;
  font-family: inherit;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.iw-shelf-buy-btn:hover:not(:disabled) {
  background: rgba(242, 179, 91, 0.34);
}
.iw-shelf-buy-btn:disabled {
  cursor: not-allowed;
  opacity: 0.52;
  border-color: rgba(233, 225, 207, 0.2);
  background: rgba(233, 225, 207, 0.06);
  color: #BFB39E;
}
.iw-shelf-buy-btn.is-price-discounted {
  border-color: #79C79B;
  box-shadow: inset 0 0 0 1px rgba(121, 199, 155, 0.45);
}
.iw-shop-footer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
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

/* Center Column: Deck & Wax Seals (compact 3-row services for 720p) */
.iw-deck-services {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 7px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-deck-services.is-n1-deferred {
  opacity: 0.62;
  transition: opacity 160ms ease;
}
.iw-deck-services.is-n1-deferred:hover,
.iw-deck-services.is-n1-deferred:focus-within {
  opacity: 1;
}
.iw-service-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-service-row .iw-btn-ghost {
  padding: 2.5px 6px;
  font-size: 10.5px;
}
.iw-service-row .iw-btn-ghost.is-craft-service-rec:not(:disabled) {
  border-color: rgba(242, 179, 91, 0.82);
  background: rgba(242, 179, 91, 0.14);
  color: #FFEBB8;
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.3);
}
.iw-service-row .iw-btn-ghost.is-craft-service-rec.is-active:not(:disabled) {
  background: ${UI_THEME.lanternWarm};
  color: ${UI_THEME.inkBlack};
}
.iw-deck-craft-guide {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3.5px 7px;
  border-radius: 5px;
  background: rgba(61, 102, 96, 0.24);
  border: 1px solid rgba(114, 175, 165, 0.44);
  font-size: 10.5px;
  line-height: 1.3;
  color: #DDF3EE;
}
.iw-deck-craft-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  background: #234942;
  border: 1px solid rgba(140, 200, 190, 0.48);
  color: #E4F8F4;
  font-size: 9.5px;
  font-weight: 900;
  white-space: nowrap;
}
.iw-deck-craft-text {
  font-weight: 700;
  color: #E7F3EE;
}
.iw-deck-health-slot {
  flex-shrink: 0;
  padding: 1px 0 0;
}
.iw-deck-health-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  gap: 6px;
  padding: 3px 8px;
  min-height: 24px;
  border-radius: 5px;
  border: 1px solid rgba(26, 23, 20, 0.24);
  background: rgba(243, 236, 221, 0.72);
  font-size: 11px;
  line-height: 1.3;
  color: #1A1714;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.iw-deck-health-pill {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background: #3B2B12;
  color: #FCE4A6;
}
.iw-deck-health-pill.is-strong {
  background: #1E463F;
  color: #E6F7F2;
}
.iw-deck-health-pill.is-shaping {
  background: #3B2B12;
  color: #FCE4A6;
}
.iw-deck-health-pill.is-scattered {
  background: #46434A;
  color: #EEEAE2;
}
.iw-deck-health-metric {
  flex: 1 1 auto;
  min-width: 0;
  text-align: right;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #2B241D;
}
.iw-deck-health-bar.is-preview-upgrade {
  background: #EDF6F2;
  border-color: #2C6B5E;
}
.iw-deck-health-bar.is-preview-upgrade .iw-deck-health-pill {
  background: #1C594D;
  color: #E6FAF4;
}
.iw-deck-health-bar.is-preview-upgrade .iw-deck-health-metric {
  color: #18473D;
}
.iw-deck-health-bar.is-preview-downgrade {
  background: #EAE7E1;
  border-color: #5C5863;
}
.iw-deck-health-bar.is-preview-downgrade .iw-deck-health-pill {
  background: #45414C;
  color: #F0ECE4;
}
.iw-deck-health-bar.is-preview-downgrade .iw-deck-health-metric {
  color: #4B4652;
}
.iw-deck-health-bar.is-preview-neutral {
  background: #F5EFE2;
  border-color: #8B7350;
}
.iw-deck-mode-banner {
  padding: 4px 7px;
  border-radius: 5px;
  font-size: 10.5px;
  font-weight: 700;
  background: rgba(242, 179, 91, 0.16);
  border: 1px solid rgba(242, 179, 91, 0.48);
  color: #FFF0CC;
}
.iw-deck-stats-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  font-size: 11px;
  color: ${UI_THEME.inkMuted};
  font-variant-numeric: tabular-nums;
}
.iw-deck-filter-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
}
.iw-deck-filter-pill {
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid rgba(233, 225, 207, 0.2);
  background: rgba(21, 18, 14, 0.62);
  color: #DFD5C2;
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
}
.iw-deck-filter-pill:hover:not(:disabled) {
  border-color: rgba(242, 179, 91, 0.72);
  background: rgba(242, 179, 91, 0.16);
  color: #FFF2CC;
}
.iw-deck-filter-pill.is-active,
.iw-deck-filter-pill.is-pinned {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.28);
  color: #FFF6DC;
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55);
}
.iw-deck-filter-pill.is-zero,
.iw-deck-filter-pill:disabled {
  opacity: 0.44;
  cursor: default;
}
.iw-deck-filter-clear {
  cursor: pointer;
  display: none;
  align-items: center;
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid rgba(242, 179, 91, 0.62);
  background: rgba(242, 179, 91, 0.14);
  color: #FFE8B0;
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.35;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-deck-filter-clear:hover {
  background: rgba(242, 179, 91, 0.28);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-deck-rank-strip {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 4px 6px;
  border-radius: 5px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-deck-rank-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
}
.iw-deck-rank-status {
  flex: 1 1 auto;
  font-size: 10px;
  font-weight: 700;
  color: #D2C7B2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.iw-deck-rank-status.is-shelf-spotlight {
  color: #C7EFE8;
  font-weight: 800;
}
.iw-deck-rank-status.is-shelf-warn {
  color: #FFE2A8;
  text-shadow: 0 0 6px rgba(242, 179, 91, 0.35);
}
.iw-deck-sort-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}
.iw-deck-sort-btn {
  cursor: pointer;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid rgba(233, 225, 207, 0.24);
  background: rgba(233, 225, 207, 0.06);
  color: #C7BCA7;
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.35;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}
.iw-deck-sort-btn:hover:not(:disabled) {
  background: rgba(233, 225, 207, 0.14);
  color: ${UI_THEME.xuanPaper};
}
.iw-deck-sort-btn.is-active {
  background: rgba(242, 179, 91, 0.24);
  border-color: rgba(242, 179, 91, 0.78);
  color: #FFF2CC;
}
.iw-deck-sort-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.iw-deck-rank-grid {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 2.5px;
}
.iw-deck-rank-pill {
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2px 1px;
  border-radius: 4px;
  border: 1px solid rgba(233, 225, 207, 0.18);
  background: rgba(21, 18, 14, 0.62);
  color: #DFD5C2;
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
  transition: border-color 110ms ease, background 110ms ease, transform 110ms ease;
}
.iw-deck-rank-pill:hover:not(:disabled) {
  border-color: rgba(242, 179, 91, 0.72);
  background: rgba(242, 179, 91, 0.16);
}
.iw-deck-rank-pill.is-peak {
  border-color: rgba(242, 179, 91, 0.68);
  background: rgba(242, 179, 91, 0.14);
  color: #FFF0C4;
}
.iw-deck-rank-pill.is-scarce {
  border-style: dashed;
  border-color: rgba(217, 167, 43, 0.76);
  background: rgba(217, 167, 43, 0.12);
  color: #F6DE9F;
}
.iw-deck-rank-pill.is-zero {
  opacity: 0.46;
  cursor: default;
}
.iw-deck-rank-pill.is-active,
.iw-deck-rank-pill.is-pinned {
  border-style: solid;
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.28);
  color: #FFF6DC;
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55);
}
.iw-deck-filter-pill.is-pinned.is-suspended,
.iw-deck-rank-pill.is-pinned.is-suspended {
  border-style: dashed;
  border-color: rgba(242, 179, 91, 0.52);
  background: rgba(242, 179, 91, 0.1);
  color: #D7C8AA;
  box-shadow: none;
  opacity: 0.72;
}
.iw-deck-rank-num {
  font-size: 10px;
  font-weight: 900;
}
.iw-deck-rank-cnt {
  font-size: 9px;
  font-weight: 700;
  color: #B8AC97;
}
.iw-deck-rank-pill.is-peak .iw-deck-rank-cnt,
.iw-deck-rank-pill.is-active .iw-deck-rank-cnt,
.iw-deck-rank-pill.is-pinned .iw-deck-rank-cnt {
  color: #FFEBB8;
}
.iw-deck-rank-pill.is-scarce .iw-deck-rank-cnt {
  color: #F2D07D;
}
.iw-deck-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: 5px;
}
.iw-deck-card {
  position: relative;
  padding: 5px 4px;
  border-radius: 6px;
  background: linear-gradient(170deg, ${UI_THEME.xuanPaperLight}, ${UI_THEME.xuanPaper});
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2.5px;
  cursor: default;
  transition: transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.iw-deck-card.is-selectable {
  cursor: pointer;
}
.iw-deck-card.is-selectable:hover {
  transform: translateY(-3px);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.45), 0 0 0 1.5px ${UI_THEME.lanternWarm};
}
.iw-deck-card.is-ineligible {
  opacity: 0.34;
  cursor: not-allowed;
  filter: grayscale(0.45);
}
.iw-deck-card.is-just-added {
  border-color: ${UI_THEME.lanternWarm};
  background: linear-gradient(170deg, #FFF9EB, #F5E7C6);
  box-shadow: 0 0 0 1.5px ${UI_THEME.lanternWarm}, 0 3px 10px rgba(242, 179, 91, 0.35);
}
.iw-deck-card.is-craft-rec {
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.65), 0 0 10px rgba(242, 179, 91, 0.28);
}
.iw-shop-col .iw-deck-card.is-build-core {
  border-color: #C99438;
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.45);
}
.iw-shop-col .iw-deck-card.is-build-filler {
  opacity: 0.78;
  border-style: dashed;
  border-color: rgba(26, 23, 20, 0.68);
}
.iw-deck-card-core-tag {
  position: absolute;
  top: -6px;
  left: -5px;
  padding: 0 4px;
  height: 14px;
  line-height: 14px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 900;
  background: ${UI_THEME.inkBlack};
  color: #F6DC9E;
  border: 1px solid ${UI_THEME.lanternWarm};
  pointer-events: none;
  z-index: 3;
}
.iw-deck-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.iw-deck-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.iw-deck-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.35;
  background: rgba(233, 225, 207, 0.06);
  border: 1px solid rgba(233, 225, 207, 0.16);
  color: #D2C7B2;
}
.iw-deck-group-head.is-core {
  background: rgba(242, 179, 91, 0.14);
  border-color: rgba(242, 179, 91, 0.48);
  color: #FFEBB8;
}
.iw-deck-group-head.is-filler {
  background: rgba(217, 167, 43, 0.1);
  border-style: dashed;
  border-color: rgba(217, 167, 43, 0.46);
  color: #E8D2A2;
}
.iw-deck-group-count {
  font-size: 9.5px;
  font-weight: 700;
  color: #B8AC97;
  font-variant-numeric: tabular-nums;
}
.iw-deck-group-head.is-core .iw-deck-group-count {
  color: #F6DC9E;
}
.iw-deck-group-head.is-filler .iw-deck-group-count {
  color: #E6C989;
}
.iw-deck-prune-nudge {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 7px;
  border-radius: 5px;
  background: rgba(242, 179, 91, 0.11);
  border: 1px solid rgba(242, 179, 91, 0.46);
}
.iw-deck-prune-text {
  min-width: 0;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1.3;
  color: #F5E2B8;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-deck-prune-cta {
  cursor: pointer;
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid rgba(242, 179, 91, 0.72);
  background: rgba(242, 179, 91, 0.22);
  color: #FFF4D4;
  font-family: inherit;
  font-size: 10px;
  font-weight: 900;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-deck-prune-cta:hover:not(:disabled) {
  background: rgba(242, 179, 91, 0.34);
  border-color: ${UI_THEME.lanternWarm};
}
.iw-deck-prune-cta:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.iw-shop-col .iw-deck-card.is-rank-match:not(.is-ineligible) {
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.85), 0 4px 10px rgba(242, 179, 91, 0.28);
}
.iw-shop-col .iw-deck-card.is-rank-match.is-ineligible {
  opacity: 0.56;
  border-style: dashed;
  border-color: rgba(242, 179, 91, 0.72);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.45);
}
.iw-shop-col .iw-deck-card.is-rank-dimmed {
  opacity: 0.34;
}
.iw-deck-card-rec-tag {
  position: absolute;
  top: -6px;
  left: -5px;
  padding: 0 4px;
  height: 14px;
  line-height: 14px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 900;
  background: #234942;
  color: #E4F8F4;
  border: 1px solid ${UI_THEME.lanternWarm};
  pointer-events: none;
  z-index: 3;
}
.iw-deck-card-new-tag {
  position: absolute;
  top: -6px;
  right: -5px;
  padding: 0 4px;
  height: 14px;
  line-height: 14px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 900;
  background: ${UI_THEME.lanternWarm};
  color: ${UI_THEME.inkBlack};
  border: 1px solid ${UI_THEME.inkBlack};
  pointer-events: none;
  z-index: 4;
}
.iw-deck-grid.is-dup-mode {
  row-gap: 11px;
  padding-bottom: 6px;
}
.iw-deck-card.has-copy-tag {
  padding-bottom: 11px;
}
.iw-deck-card-copy-tag {
  position: absolute;
  bottom: -4px;
  right: -4px;
  padding: 0 4px;
  height: 13px;
  line-height: 13px;
  border-radius: 999px;
  font-size: 8.5px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background: ${UI_THEME.inkBlack};
  color: #E7DEC9;
  border: 1px solid #8D8272;
  pointer-events: none;
  z-index: 3;
}
.iw-deck-card-copy-tag.is-capped {
  background: #3E3323;
  color: #F6DC9E;
  border-color: ${UI_THEME.lanternWarm};
}
.iw-deck-added-banner {
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(242, 179, 91, 0.14);
  border: 1px solid rgba(242, 179, 91, 0.55);
  color: #FFEBB8;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.3;
  margin-bottom: 6px;
}
.iw-shop-fullhp-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(94, 178, 152, 0.16);
  border: 1px solid rgba(116, 204, 176, 0.52);
  color: #C4F2E2;
  white-space: nowrap;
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

/* Right Column: 2-Second Build Overview (720p one-screen fit + zero-jump floating previews) */
.iw-overview-block {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 5px 7px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.04);
  border: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-shop-col .iw-wick-zone.is-inline,
.iw-sandbox-col .iw-wick-zone.is-inline {
  width: 100%;
  max-width: 100%;
  align-items: stretch;
}
.iw-shop-col .iw-wick-row,
.iw-sandbox-col .iw-wick-row {
  width: 100%;
  max-width: 100%;
  gap: 0;
}
.iw-shop-col .iw-wick-bar {
  width: 100%;
  max-width: 100%;
  padding: 7px 4px 4px;
  gap: 2px;
  justify-content: space-between;
}
.iw-shop-col .iw-wick-slot {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
  max-width: none;
  height: 54px;
  padding: 4px 2px 3px;
  gap: 1px;
}
.iw-shop-col .iw-wick-slot > span:not(.iw-wick-sect-dot):not(.iw-wick-dual-badge) svg {
  width: 20px;
  height: 20px;
}
.iw-shop-col .iw-wick-arrow {
  flex: 0 0 auto;
  font-size: 10px;
  padding: 0;
  line-height: 1;
}
.iw-shop-col .iw-wick-name {
  font-size: 10px;
}
.iw-shop-col .iw-wick-order-num {
  top: 2px;
  left: 3px;
  font-size: 8px;
}
.iw-shop-col .iw-wick-sect-dot {
  top: 2px;
  right: 2px;
}
.iw-shop-col .iw-wick-slot .iw-wick-stack-badge {
  top: -6px;
  font-size: 8.5px;
  padding: 0 3px;
}
.iw-shop-col .iw-wick-slot:first-child .iw-wick-tooltip {
  left: 0;
  transform: none;
}
.iw-shop-col .iw-wick-slot:last-child .iw-wick-tooltip {
  left: auto;
  right: 0;
  transform: none;
}
.iw-sandbox-col .iw-wick-bar {
  width: 100%;
  max-width: 100%;
  padding: 6px 6px;
  gap: 3px;
  justify-content: center;
}
.iw-sandbox-col .iw-wick-slot {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
  max-width: 78px;
}
.iw-overview-subtitle {
  font-size: 11px;
  font-weight: 800;
  color: ${UI_THEME.lanternWarm};
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.iw-wick-order-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 4px;
  padding: 4px 7px;
  border-radius: 5px;
  background: rgba(242, 179, 91, 0.14);
  border: 1px solid rgba(242, 179, 91, 0.62);
  font-size: 10.5px;
  line-height: 1.3;
  color: #FFEBB8;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-wick-order-bar.is-previewable:hover {
  background: rgba(242, 179, 91, 0.2);
  border-color: rgba(242, 179, 91, 0.88);
}
.iw-wick-order-text {
  font-weight: 800;
}
.iw-wick-opt-btn {
  flex-shrink: 0;
  cursor: pointer;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1.5px solid ${UI_THEME.inkBlack};
  background: linear-gradient(180deg, #F6CB7A, ${UI_THEME.lanternWarm});
  color: ${UI_THEME.inkBlack};
  font-family: inherit;
  font-size: 10px;
  font-weight: 900;
  line-height: 1.25;
  white-space: nowrap;
  transition: filter 120ms ease, transform 120ms ease;
}
.iw-wick-opt-btn:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.iw-wick-opt-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.iw-wick-preview-banner {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 25;
  pointer-events: none;
  display: none;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(242, 179, 91, 0.55);
  background: #181410;
  color: #F5E6C8;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.32;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.72);
}
.iw-wick-preview-banner.is-visible {
  display: flex;
}
.iw-wick-preview-banner.is-tier-unlock {
  border-color: rgba(242, 179, 91, 0.88);
  background: linear-gradient(180deg, #2E2212, #19140E);
  color: #FFF6DC;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.76), 0 0 12px rgba(242, 179, 91, 0.3);
}
.iw-wick-preview-banner.is-caution {
  border-color: rgba(217, 167, 43, 0.78);
  background: linear-gradient(180deg, #2C2414, #18140E);
  color: #F4E6C5;
}
.iw-wick-preview-banner.is-sell-safe {
  border-color: rgba(114, 175, 165, 0.62);
  background: linear-gradient(180deg, #192A27, #121917);
  color: #E2F4F0;
}
.iw-wick-slot.is-wick-sell-target {
  border-style: dashed;
  border-color: rgba(114, 175, 165, 0.85);
  box-shadow: 0 0 0 1.5px rgba(114, 175, 165, 0.45);
  transform: translateY(-2px);
}
.iw-wick-slot.is-wick-sell-target.is-caution {
  border-color: rgba(242, 179, 91, 0.92);
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.55);
}
.iw-wick-slot.is-wick-reorder-target {
  border-style: dashed;
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.52);
  transform: translateY(-2px);
}
.iw-wick-slot.is-swap-target {
  border-style: dashed;
  border-color: #52C4A8;
  box-shadow: 0 0 0 1.5px rgba(82, 196, 168, 0.58), 0 0 10px rgba(82, 196, 168, 0.34);
  transform: translateY(-2px);
}
.iw-wick-slot.is-swap-target.is-downgrade {
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.52), 0 0 8px rgba(242, 179, 91, 0.28);
}
.iw-service-row .iw-btn-ghost.is-sell-caution:hover:not(:disabled),
.iw-service-row .iw-btn-ghost.is-sell-caution:focus-visible:not(:disabled) {
  border-color: rgba(242, 179, 91, 0.82);
  background: rgba(242, 179, 91, 0.16);
  color: #FFEBB8;
}
.iw-wick-preview-caution {
  font-size: 10.5px;
  font-weight: 700;
  color: #F2D07D;
  line-height: 1.32;
  padding: 2px 0;
  border-top: 1px solid rgba(233, 225, 207, 0.14);
}
.iw-wick-preview-banner.is-blocked {
  border-color: rgba(217, 167, 43, 0.68);
  background: linear-gradient(180deg, #23222C, #16161D);
  color: #F2E3BF;
}
.iw-wick-preview-swap {
  font-size: 10px;
  font-weight: 800;
  line-height: 1.28;
  padding: 2px 5px;
  border-radius: 4px;
  border: 1px solid rgba(82, 196, 168, 0.58);
  background: rgba(28, 72, 65, 0.52);
  color: #D7F8EE;
  text-wrap: balance;
}
.iw-wick-preview-swap.is-downgrade {
  border-color: rgba(162, 152, 176, 0.52);
  background: rgba(58, 54, 68, 0.58);
  color: #EAE4F2;
}
.iw-wick-preview-swap.is-neutral {
  border-color: rgba(217, 167, 43, 0.52);
  background: rgba(68, 55, 32, 0.46);
  color: #F5E6C2;
}
.iw-wick-preview-detail {
  font-size: 10px;
  font-weight: 500;
  color: #D7CBB6;
  line-height: 1.32;
}
.iw-weapon-slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.iw-weapon-slot {
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px dashed rgba(233, 225, 207, 0.22);
  background: rgba(21, 18, 14, 0.65);
  font-size: 10.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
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
.iw-weapon-slot.is-just-bought {
  border-color: ${UI_THEME.lanternWarm};
  background: linear-gradient(135deg, rgba(242, 179, 91, 0.24) 0%, rgba(242, 179, 91, 0.1) 100%);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55), 0 0 10px rgba(242, 179, 91, 0.32);
}
.iw-weapon-slot.is-weapon-target-slot {
  border-style: dashed;
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.14);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.42);
}
.iw-weapon-slot.is-weapon-sell-target {
  border-style: dashed;
  border-color: rgba(114, 175, 165, 0.85);
  background: rgba(35, 73, 66, 0.28);
  box-shadow: 0 0 0 1px rgba(114, 175, 165, 0.45);
}
.iw-weapon-slot.is-weapon-sell-target.is-caution {
  border-color: rgba(242, 179, 91, 0.92);
  background: rgba(242, 179, 91, 0.16);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.52);
}
.iw-weapon-slot .iw-btn-ghost.is-sell-caution:hover:not(:disabled),
.iw-weapon-slot .iw-btn-ghost.is-sell-caution:focus-visible:not(:disabled) {
  border-color: rgba(242, 179, 91, 0.82);
  background: rgba(242, 179, 91, 0.18);
  color: #FFEBB8;
}
.iw-weapon-preview-banner {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 25;
  pointer-events: none;
  display: none;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(242, 179, 91, 0.55);
  background: #181410;
  color: #F5E6C8;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.32;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.72);
}
.iw-weapon-preview-banner.is-visible {
  display: flex;
}
.iw-weapon-preview-banner.is-merge-upgrade {
  border-color: rgba(242, 179, 91, 0.88);
  background: linear-gradient(180deg, #2E2212, #19140E);
  color: #FFF6DC;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.76), 0 0 12px rgba(242, 179, 91, 0.3);
}
.iw-weapon-preview-banner.is-caution {
  border-color: rgba(217, 167, 43, 0.78);
  background: linear-gradient(180deg, #2C2414, #18140E);
  color: #F4E6C5;
}
.iw-weapon-preview-banner.is-sell-safe {
  border-color: rgba(114, 175, 165, 0.62);
  background: linear-gradient(180deg, #192A27, #121917);
  color: #E2F4F0;
}
.iw-weapon-preview-banner.is-blocked {
  border-color: rgba(217, 167, 43, 0.68);
  background: linear-gradient(180deg, #23222C, #16161D);
  color: #F2E3BF;
}
.iw-weapon-preview-detail {
  font-size: 10px;
  font-weight: 500;
  color: #D7CBB6;
  line-height: 1.32;
}
.iw-tier-pill {
  font-size: 9.5px;
  font-weight: 800;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(242, 179, 91, 0.24);
  color: #FFEBB8;
  font-variant-numeric: tabular-nums;
}
.iw-manual-preview-banner {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 25;
  pointer-events: none;
  display: none;
  padding: 4px 7px;
  border-radius: 5px;
  border: 1px solid rgba(102, 198, 179, 0.62);
  background: linear-gradient(180deg, rgba(24, 42, 38, 0.97), rgba(18, 25, 23, 0.97));
  color: #DDF4EE;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.72);
}
.iw-manual-preview-banner.is-visible {
  display: block;
}
.iw-manual-preview-banner.is-high-tier {
  border-color: rgba(242, 179, 91, 0.85);
  background: linear-gradient(180deg, rgba(46, 35, 19, 0.97), rgba(26, 21, 15, 0.97));
  color: #FFF4D2;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.76), 0 0 10px rgba(242, 179, 91, 0.28);
}
.iw-manual-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2.5px 4px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.iw-manual-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 1.5px 5px;
  border-radius: 4px;
  border: 1px solid transparent;
  background: rgba(21, 18, 14, 0.55);
  color: ${UI_THEME.inkMuted};
  transition: opacity 120ms ease, border-color 120ms ease, background 120ms ease;
}
.iw-manual-name-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.iw-manual-lv {
  white-space: nowrap;
  flex-shrink: 0;
}
.iw-manual-cell.is-build-core {
  color: #F4E7CA;
  border-color: rgba(242, 179, 91, 0.42);
  background: rgba(242, 179, 91, 0.1);
}
.iw-manual-cell.is-upgraded {
  color: #FFEBB8;
  background: rgba(242, 179, 91, 0.16);
  border: 1px solid rgba(242, 179, 91, 0.4);
}
.iw-manual-cell.is-manual-maxed {
  color: #FFF4D2;
  border-color: rgba(242, 179, 91, 0.72);
  background: rgba(242, 179, 91, 0.2);
}
.iw-manual-cell.is-manual-maxed .iw-manual-lv {
  color: #FFE08A;
  font-weight: 800;
}
.iw-manual-cell.is-just-upgraded {
  border-color: ${UI_THEME.lanternWarm};
  background: rgba(242, 179, 91, 0.22);
  box-shadow: 0 0 0 1px rgba(242, 179, 91, 0.55);
}
.iw-manual-cell.is-manual-candidate {
  border-color: rgba(242, 179, 91, 0.58);
  background: rgba(242, 179, 91, 0.14);
  color: #F6E9CE;
}
.iw-manual-cell.is-manual-candidate .iw-manual-lv {
  color: #FFE5A3;
  font-weight: 800;
}
.iw-manual-cell.is-manual-priority {
  border-color: rgba(102, 198, 179, 0.88);
  background: linear-gradient(135deg, rgba(58, 134, 120, 0.28) 0%, rgba(242, 179, 91, 0.16) 100%);
  color: #E8FBF6;
  box-shadow: 0 0 0 1px rgba(102, 198, 179, 0.44);
}
.iw-manual-cell.is-manual-priority .iw-manual-lv {
  color: #B8F5E8;
  font-weight: 900;
}
.iw-manual-cell.is-manual-excluded {
  opacity: 0.36;
  border-color: rgba(233, 225, 207, 0.12);
  background: rgba(18, 15, 12, 0.45);
  color: ${UI_THEME.inkMuted};
  box-shadow: none;
}
.iw-manual-core-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 900;
  line-height: 1.3;
  white-space: nowrap;
  background: rgba(242, 179, 91, 0.24);
  border: 1px solid rgba(242, 179, 91, 0.62);
  color: #FFF0C4;
  letter-spacing: 0.02em;
}
.iw-manual-core-tag.is-on-paper {
  padding: 1px 5px;
  font-size: 10px;
  background: #2A1F0E;
  border-color: #C6922B;
  color: #FFE8AC;
}
.iw-stat-preview-banner {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 25;
  pointer-events: none;
  display: none;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 5px;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.3;
  background: linear-gradient(180deg, rgba(46, 34, 18, 0.97), rgba(25, 20, 14, 0.97));
  border: 1px solid rgba(242, 179, 91, 0.68);
  color: #FFF0CC;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.72);
}
.iw-stat-preview-banner.is-visible {
  display: flex;
}
.iw-stat-preview-banner.is-danger {
  background: linear-gradient(180deg, rgba(54, 24, 20, 0.97), rgba(28, 18, 16, 0.97));
  border-color: rgba(212, 118, 102, 0.72);
  color: #F6CFC8;
}
.iw-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.5px 5px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.iw-stat-line {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 4px;
  padding: 0.5px 4px;
  border-radius: 4px;
  border: 1px solid transparent;
  color: #DFD5C2;
  line-height: 1.24;
  transition: background 120ms ease, border-color 120ms ease;
}
.iw-stat-line > span:last-child {
  text-align: right;
}
.iw-stat-line .is-pos { color: #B9E5EC; font-weight: 700; }
.iw-stat-line .is-neg { color: #C2A88C; }
.iw-stat-line .is-cap { color: ${UI_THEME.lanternWarm}; font-weight: 800; }
.iw-stat-line.is-stat-changed {
  background: rgba(242, 179, 91, 0.14);
  border-color: rgba(242, 179, 91, 0.42);
}
.iw-stat-line.is-stat-changed > span:first-child {
  color: #FFF0CC;
}
.iw-stat-line.is-preview-up {
  background: rgba(62, 124, 140, 0.26);
  border-color: rgba(114, 192, 208, 0.5);
}
.iw-stat-line.is-preview-up > span:last-child {
  color: #D2F4FA;
  font-weight: 800;
}
.iw-stat-line.is-preview-down {
  background: rgba(194, 140, 92, 0.18);
  border-color: rgba(212, 162, 114, 0.46);
}
.iw-stat-line.is-preview-down > span:last-child {
  color: #F0CFA9;
  font-weight: 700;
}
.iw-stat-line.is-preview-capped {
  background: rgba(242, 179, 91, 0.18);
  border-color: rgba(242, 179, 91, 0.58);
}
.iw-stat-line.is-preview-capped > span:last-child {
  color: #FFE49E;
  font-weight: 800;
}
.iw-stat-line.is-preview-danger {
  background: rgba(182, 82, 66, 0.24);
  border-color: rgba(212, 118, 102, 0.62);
}
.iw-stat-line.is-preview-danger > span:last-child {
  color: #FAD0C8;
  font-weight: 800;
}
/* Boss 前夜（N6/N13/N19）右栏 720p 紧凑间距：抵消顶部备战条高度，确保 5 芯跨 3 门时 13 项属性末行「手牌上限」完整不裁切 */
.iw-shop-backdrop.has-boss-eve .iw-shop-columns > .iw-shop-col:last-child {
  padding: 4px 8px;
  gap: 2.5px;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-columns > .iw-shop-col:last-child .iw-shop-scroll {
  gap: 2.5px;
}
.iw-shop-backdrop.has-boss-eve .iw-overview-block {
  padding: 3px 6px;
  gap: 1.5px;
}
.iw-shop-backdrop.has-boss-eve .iw-overview-block .iw-col-subtitle {
  font-size: 10px;
  line-height: 1.2;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-wick-zone.is-inline {
  gap: 3px;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-wick-bar {
  padding: 4px 4px 2px;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-wick-slot {
  height: 46px;
  padding: 2px 2px 1px;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-sect-strip {
  gap: 3px;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-sect-pill {
  padding: 1px 6px;
  gap: 3px;
  font-size: 10px;
  line-height: 1.25;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-sect-step {
  font-size: 9.5px;
  padding: 0 3px;
}
.iw-shop-backdrop.has-boss-eve .iw-shop-col .iw-sect-specialty {
  font-size: 9.5px;
  padding: 0 4px;
}
.iw-shop-backdrop.has-boss-eve .iw-overview-block .iw-service-row {
  gap: 2.5px;
}
.iw-shop-backdrop.has-boss-eve .iw-overview-block .iw-service-row .iw-btn-ghost {
  padding: 1px 4.5px;
  font-size: 9.5px;
  line-height: 1.25;
}
.iw-shop-backdrop.has-boss-eve .iw-weapon-slots {
  gap: 2.5px;
}
.iw-shop-backdrop.has-boss-eve .iw-weapon-slot {
  padding: 1.5px 6px;
}
.iw-shop-backdrop.has-boss-eve .iw-manual-grid {
  gap: 1px 4px;
}
.iw-shop-backdrop.has-boss-eve .iw-manual-cell {
  padding: 1px 5px;
}
.iw-shop-backdrop.has-boss-eve .iw-stats-grid {
  gap: 1px 5px;
}
.iw-shop-backdrop.has-boss-eve .iw-stat-line {
  padding: 0 4px;
  line-height: 1.18;
}
.iw-owned-items-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-owned-item-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.25;
  background: rgba(21, 18, 14, 0.62);
  border: 1px solid rgba(233, 225, 207, 0.2);
  border-left: 3px solid var(--item-accent, #7A8E96);
  color: #E7DEC9;
  font-variant-numeric: tabular-nums;
  cursor: default;
  transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}
.iw-owned-item-pill.is-legendary {
  background: rgba(242, 179, 91, 0.14);
  border-color: rgba(242, 179, 91, 0.52);
  border-left: 3px solid ${UI_THEME.lanternWarm};
  color: #FFF2CC;
}
.iw-owned-item-pill.is-just-bought {
  background: linear-gradient(135deg, rgba(242, 179, 91, 0.28) 0%, rgba(242, 179, 91, 0.14) 100%);
  border-color: ${UI_THEME.lanternWarm};
  border-left: 3px solid ${UI_THEME.lanternWarm};
  color: #FFF6DC;
  box-shadow: 0 0 8px rgba(242, 179, 91, 0.35);
}
.iw-paper-panel .iw-owned-item-pill {
  background: rgba(247, 241, 229, 0.94);
  border: 1px solid rgba(26, 23, 20, 0.24);
  border-left: 3px solid var(--item-accent, #7A8E96);
  color: ${UI_THEME.inkDarkText};
}
.iw-paper-panel .iw-owned-item-pill.is-legendary {
  background: rgba(242, 179, 91, 0.24);
  border-color: rgba(154, 102, 22, 0.62);
  border-left: 3px solid #C6831E;
  color: #2B1E0D;
}

.iw-weapon-tier-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2.5px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.25;
  background: rgba(21, 18, 14, 0.68);
  border: 1px solid rgba(233, 225, 207, 0.22);
  border-left: 3px solid var(--wp-c, #BFA272);
  color: #EFE6D2;
  font-variant-numeric: tabular-nums;
  cursor: default;
}
.iw-weapon-tier-pill.is-tier-4 {
  background: rgba(242, 179, 91, 0.15);
  border-color: rgba(242, 179, 91, 0.56);
  color: #FFF4D6;
}
.iw-weapon-tier-badge {
  font-size: 9.5px;
  font-weight: 900;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(233, 225, 207, 0.14);
  color: var(--wp-c, #FFEBB8);
}
.iw-weapon-tier-pill.is-tier-2 .iw-weapon-tier-badge {
  color: #8CD3E3;
}
.iw-weapon-tier-pill.is-tier-3 .iw-weapon-tier-badge {
  color: #D2B2EC;
}
.iw-weapon-tier-pill.is-tier-4 .iw-weapon-tier-badge {
  background: rgba(242, 179, 91, 0.26);
  color: #FFF4D6;
}
.iw-weapon-tier-meta {
  font-size: 10px;
  font-weight: 500;
  color: #B8AC97;
}
.iw-paper-panel .iw-weapon-tier-pill {
  background: rgba(247, 241, 229, 0.94);
  border: 1px solid rgba(26, 23, 20, 0.24);
  border-left: 3px solid var(--wp-c, #BFA272);
  color: ${UI_THEME.inkDarkText};
}
.iw-paper-panel .iw-weapon-tier-pill.is-tier-4 {
  background: rgba(242, 179, 91, 0.24);
  border-color: rgba(154, 102, 22, 0.62);
  color: #2B1E0D;
}
.iw-paper-panel .iw-weapon-tier-pill .iw-weapon-tier-badge {
  background: rgba(26, 23, 20, 0.1);
  color: ${UI_THEME.inkDarkText};
}
.iw-paper-panel .iw-weapon-tier-pill.is-tier-4 .iw-weapon-tier-badge {
  background: rgba(154, 102, 22, 0.26);
  color: #2B1E0D;
}
.iw-paper-panel .iw-weapon-tier-meta {
  color: ${UI_THEME.inkDarkMuted};
}

/* Card Pack Pick Overlay (3-4 cards side-by-side) */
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
  padding: 15px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 11px;
  min-width: 420px;
  max-width: min(640px, 92%);
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.lanternWarm};
}
.iw-pack-tag-row {
  display: flex;
  justify-content: center;
  margin-top: 5px;
}
.iw-pack-deck-bar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  padding: 3px 9px;
  border-radius: 5px;
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.2);
  color: #DFD5C2;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.iw-pack-build-pill {
  padding: 0.5px 6px;
  border-radius: 4px;
  background: ${UI_THEME.lanternWarm};
  color: ${UI_THEME.inkBlack};
  font-size: 10px;
  font-weight: 900;
  white-space: nowrap;
}
.iw-pack-choices {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  flex-wrap: nowrap;
  gap: 14px;
  max-width: 100%;
}
.iw-pack-choices.is-wide {
  gap: 12px;
}
.iw-pack-card-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.iw-pack-fit-slot {
  min-height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.iw-pack-fit-badge {
  padding: 1px 7px;
  border-radius: 4px;
  background: rgba(242, 179, 91, 0.22);
  border: 1px solid rgba(242, 179, 91, 0.78);
  color: #FFEBB8;
  font-size: 10px;
  font-weight: 900;
  line-height: 1.3;
  white-space: nowrap;
}
.iw-pack-caution-badge {
  padding: 1px 7px;
  border-radius: 4px;
  background: rgba(217, 167, 43, 0.16);
  border: 1px solid rgba(217, 167, 43, 0.56);
  color: #F2DB9F;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.3;
  white-space: nowrap;
}
.iw-pack-cap-badge {
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(54, 52, 56, 0.85);
  border: 1px solid rgba(233, 225, 207, 0.35);
  color: #D5D2D8;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.3;
  white-space: nowrap;
}
.iw-pack-card-col .iw-card:hover {
  transform: translateY(-3px);
}
.iw-pack-card-col .iw-card.is-pack-fit {
  box-shadow: 0 0 0 1.5px rgba(242, 179, 91, 0.85), 0 8px 18px rgba(0, 0, 0, 0.42);
}
.iw-pack-card-col .iw-card.is-pack-caution {
  opacity: 0.82;
}
.iw-pack-card-col .iw-card.is-pack-caution:hover {
  opacity: 1;
}
.iw-pack-card-col .iw-card.is-pack-disabled {
  opacity: 0.48;
  filter: grayscale(0.45);
  cursor: not-allowed;
  transform: none;
}
.iw-pack-card-col .iw-card.is-pack-disabled:hover {
  transform: none;
  box-shadow: 0 5px 12px rgba(26, 23, 20, 0.22);
}
.iw-pack-deck-count {
  font-size: 10px;
  font-weight: 700;
  color: #BEB39E;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-pack-deck-count.is-near-cap {
  color: ${UI_THEME.lanternWarm};
  font-weight: 800;
}
.iw-pack-fit-reason {
  max-width: 122px;
  font-size: 10px;
  line-height: 1.32;
  text-align: center;
  color: #BEB39E;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.iw-pack-fit-reason.is-fit {
  color: #F4DEAA;
  font-weight: 700;
}
.iw-pack-fit-reason.is-caution {
  color: #E7CF94;
}
.iw-pack-seal-desc {
  max-width: 118px;
  padding: 3px 6px;
  border-radius: 5px;
  background: rgba(21, 18, 14, 0.86);
  border: 1px solid rgba(233, 225, 207, 0.28);
  color: #F3E4C6;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
}
.iw-pack-seal-desc.is-seal-gold_wax {
  border-color: rgba(217, 167, 43, 0.65);
  color: #FFEBB8;
}
.iw-pack-seal-desc.is-seal-glaze {
  border-color: rgba(110, 198, 214, 0.65);
  color: #C7EFF5;
}
.iw-pack-seal-desc.is-seal-cinnabar {
  background: #3F1E18;
  border-color: rgba(233, 225, 207, 0.42);
  color: #FCE7D8;
}
.iw-pack-seal-desc.is-seal-ink_seal {
  border-color: rgba(154, 107, 184, 0.65);
  color: #E5D4F3;
}
/* Boss 前夜开包弹窗内联首领战力预览（严守 §7：零 vw/vh、零红橙危色边框） */
.iw-pack-boss-context {
  margin-top: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(242, 179, 91, 0.44);
  font-size: 11px;
  font-weight: 800;
  color: #F6DFB0;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
}
.iw-pack-boss-context.is-abundant {
  background: rgba(46, 139, 122, 0.2);
  border-color: rgba(82, 196, 168, 0.56);
  color: #C7F5E9;
}
.iw-pack-boss-context.is-underpowered {
  background: rgba(94, 62, 86, 0.28);
  border-color: rgba(176, 134, 168, 0.54);
  color: #F1DCEB;
}
.iw-pack-boss-context.is-preview-upgrade {
  background: rgba(46, 139, 122, 0.28);
  border-color: #52C4A8;
  color: #DDFBF2;
}
.iw-pack-boss-context.is-preview-downgrade {
  background: rgba(94, 62, 86, 0.34);
  border-color: #B482AC;
  color: #F6E2F1;
}
/* 常规夜开包弹窗内联构筑成型度预览（严守 §7：零 vw/vh、零红橙危色边框） */
.iw-pack-health-context {
  margin-top: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(243, 236, 221, 0.1);
  border: 1px solid rgba(242, 179, 91, 0.44);
  font-size: 11px;
  font-weight: 800;
  color: #F6DFB0;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.iw-pack-health-context.is-strong {
  background: rgba(30, 70, 63, 0.42);
  border-color: rgba(82, 196, 168, 0.56);
  color: #C7F5E9;
}
.iw-pack-health-context.is-shaping {
  background: rgba(59, 43, 18, 0.46);
  border-color: rgba(242, 179, 91, 0.48);
  color: #FCE4A6;
}
.iw-pack-health-context.is-scattered {
  background: rgba(70, 67, 74, 0.48);
  border-color: rgba(176, 170, 184, 0.42);
  color: #EEEAE2;
}
.iw-pack-health-context.is-preview-upgrade {
  background: rgba(28, 89, 77, 0.54);
  border-color: #52C4A8;
  color: #E6FAF4;
}
.iw-pack-health-context.is-preview-downgrade {
  background: rgba(69, 65, 76, 0.58);
  border-color: #8C8696;
  color: #F0ECE4;
}
.iw-pack-health-context.is-preview-neutral {
  background: rgba(139, 115, 80, 0.32);
  border-color: #B89D72;
  color: #F5EFE2;
}
.iw-pack-boss-impact {
  max-width: 122px;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.28;
  text-align: center;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iw-pack-boss-impact.is-upgrade {
  background: rgba(46, 139, 122, 0.24);
  border: 1px solid rgba(82, 196, 168, 0.62);
  color: #BCEEE1;
}
.iw-pack-boss-impact.is-downgrade {
  background: rgba(94, 62, 86, 0.3);
  border: 1px solid rgba(176, 134, 168, 0.58);
  color: #F0D6EA;
}
.iw-pack-boss-impact.is-neutral {
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.24);
  color: #C5BA9F;
}
/* 常规夜开包弹窗卡片级实战均分收益胶囊（严守 §7：零 vw/vh、零红橙危色边框） */
.iw-pack-health-impact {
  max-width: 138px;
  box-sizing: border-box;
  padding: 2px 5px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.24;
  text-align: center;
  font-variant-numeric: tabular-nums;
  white-space: normal;
  overflow-wrap: break-word;
  text-wrap: balance;
}
.iw-pack-health-impact.is-best {
  background: rgba(46, 139, 122, 0.34);
  border: 1px solid #52C4A8;
  color: #E2FDF5;
  box-shadow: 0 0 8px rgba(82, 196, 168, 0.26);
}
.iw-pack-health-impact.is-upgrade {
  background: rgba(46, 139, 122, 0.22);
  border: 1px solid rgba(82, 196, 168, 0.58);
  color: #BCEEE1;
}
.iw-pack-health-impact.is-neutral {
  background: rgba(233, 225, 207, 0.08);
  border: 1px solid rgba(233, 225, 207, 0.24);
  color: #C5BA9F;
}
.iw-pack-health-impact.is-downgrade {
  background: rgba(94, 62, 86, 0.3);
  border: 1px solid rgba(176, 134, 168, 0.58);
  color: #F0D6EA;
}
.iw-manual-pack-box {
  max-width: min(760px, 94%);
}
.iw-manual-pack-box.is-wide {
  max-width: min(940px, 95%);
}
.iw-manual-pack-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(180px, 224px));
  gap: 12px;
}
.iw-manual-pack-choices.is-wide {
  grid-template-columns: repeat(4, minmax(175px, 212px));
  gap: 10px;
}
.iw-manual-scroll-card {
  cursor: pointer;
  text-align: left;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 11px;
  border-radius: 8px;
  background-color: #F3ECDD;
  background-image: url("${XUAN_PAPER_GRAIN_URI}"), linear-gradient(170deg, #F8F3E8 0%, #F3ECDD 68%, #EAE0CC 100%);
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  font-family: inherit;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
  transition: transform 140ms cubic-bezier(0.22, 1.4, 0.36, 1), border-color 140ms ease, box-shadow 140ms ease;
}
.iw-manual-scroll-card:hover {
  transform: translateY(-4px);
  border-color: ${UI_THEME.lanternWarm};
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.48), 0 0 0 1.5px ${UI_THEME.lanternWarm};
}
.iw-manual-scroll-card.is-build-core {
  border-color: #96661C;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36), inset 0 0 0 1px rgba(217, 167, 43, 0.45);
}
.iw-manual-scroll-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.iw-manual-scroll-hand-group {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.iw-manual-scroll-hand {
  font-size: 16px;
  font-weight: 900;
  color: ${UI_THEME.inkBlack};
}
.iw-manual-scroll-lv {
  font-size: 11px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 4px;
  background: ${UI_THEME.lanternWarm};
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.iw-manual-scroll-lv.is-double-level {
  background: rgba(242, 179, 91, 0.28);
  color: #7C3C04;
  border: 1px solid rgba(208, 134, 34, 0.65);
}
.iw-manual-scroll-title {
  font-size: 12px;
  font-weight: 800;
  color: #6B4408;
}
.iw-manual-scroll-math {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 5px;
  background: rgba(26, 23, 20, 0.06);
  border: 1px solid rgba(26, 23, 20, 0.2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.iw-manual-scroll-row {
  color: ${UI_THEME.inkDarkMuted};
}
.iw-manual-scroll-next {
  font-weight: 900;
  color: ${UI_THEME.inkBlack};
}
.iw-manual-scroll-score-jump {
  margin-top: 2px;
  padding-top: 2px;
  border-top: 1px dashed rgba(26, 23, 20, 0.18);
  font-size: 10.5px;
  font-weight: 900;
  color: #5C3A06;
  font-variant-numeric: tabular-nums;
}
.iw-manual-scroll-growth {
  font-size: 12px;
  font-weight: 900;
  color: #1A4E5A;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(62, 124, 140, 0.16);
  border: 1px solid ${UI_THEME.elements.frost};
  align-self: flex-start;
  font-variant-numeric: tabular-nums;
}
.iw-manual-scroll-fit {
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1.3;
  padding: 3px 6px;
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
.iw-manual-scroll-fit.is-strong {
  background: rgba(61, 102, 96, 0.16);
  border: 1px solid #3D6660;
  color: #19443D;
}
.iw-manual-scroll-fit.is-caution {
  background: rgba(217, 167, 43, 0.24);
  border: 1px solid #96661C;
  color: #5C3806;
}
.iw-manual-scroll-fit.is-neutral {
  background: rgba(26, 23, 20, 0.06);
  border: 1px solid rgba(26, 23, 20, 0.2);
  color: #4A4036;
}
.iw-manual-boss-impact {
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1.3;
  padding: 3px 6px;
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
.iw-manual-boss-impact.is-upgrade {
  background: rgba(46, 139, 122, 0.17);
  border: 1px solid #2E8B7A;
  color: #15493E;
}
.iw-manual-boss-impact.is-downgrade {
  background: rgba(94, 62, 86, 0.16);
  border: 1px solid #5E3E56;
  color: #452A3F;
}
.iw-manual-boss-impact.is-neutral {
  background: rgba(26, 23, 20, 0.06);
  border: 1px solid rgba(26, 23, 20, 0.2);
  color: #554A3E;
}
.iw-manual-scroll-card .iw-pack-health-impact {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1.3;
  padding: 3px 6px;
  border-radius: 4px;
  text-align: left;
  box-shadow: none;
}
.iw-manual-scroll-card .iw-pack-health-impact.is-best {
  background: rgba(46, 139, 122, 0.22);
  border: 1px solid #1E7A68;
  color: #0F4036;
}
.iw-manual-scroll-card .iw-pack-health-impact.is-upgrade {
  background: rgba(46, 139, 122, 0.14);
  border: 1px solid #2E8B7A;
  color: #15493E;
}
.iw-manual-scroll-card .iw-pack-health-impact.is-neutral {
  background: rgba(26, 23, 20, 0.06);
  border: 1px solid rgba(26, 23, 20, 0.2);
  color: #554A3E;
}
.iw-manual-scroll-card .iw-pack-health-impact.is-downgrade {
  background: rgba(94, 62, 86, 0.16);
  border: 1px solid #5E3E56;
  color: #452A3F;
}
.iw-manual-scroll-desc {
  font-size: 11px;
  line-height: 1.4;
  color: #3E352C;
}
.iw-manual-scroll-cta {
  text-align: center;
  padding: 5px 8px;
  border-radius: 5px;
  background: linear-gradient(180deg, #F8E0A8, ${UI_THEME.lanternWarm});
  border: 1px solid ${UI_THEME.inkBlack};
  color: ${UI_THEME.inkBlack};
  font-size: 12px;
  font-weight: 900;
}

/* --------------------- Preview Stage (独立试玩工作台) --------------------- */
.iw-preview-arena-bg {
  position: absolute;
  inset: 0;
  background-color: ${UI_THEME.nightInk};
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
  max-width: 212px;
}
.iw-preview-switcher.is-compact {
  flex-direction: row;
  align-items: center;
  max-width: none;
  padding: 5px 8px;
  gap: 6px;
}
.iw-preview-switcher-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.iw-preview-switcher-divider {
  display: none;
}
.iw-preview-switcher.is-compact .iw-preview-switcher-divider {
  display: block;
  width: 1px;
  height: 16px;
  background: rgba(233, 225, 207, 0.24);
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
@keyframes iw-wick-pulse-alt {
  0% { transform: scale(1); }
  40% { transform: translateY(-6px) scale(1.09); }
  100% { transform: scale(1); }
}
@keyframes iw-float-up {
  0% { opacity: 0; transform: translate(-50%, 6px) scale(0.86); }
  28% { opacity: 1; transform: translate(-50%, -2px) scale(1.06); }
  100% { opacity: 0; transform: translate(-50%, -10px) scale(0.95); }
}
@keyframes iw-num-pop {
  0% { transform: scale(1); }
  50% { transform: scale(1.18); }
  100% { transform: scale(1); }
}
@keyframes iw-num-pop-alt {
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
@keyframes iw-seal-slam-alt {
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
@keyframes iw-burn-shake-rec {
  0%, 100% { transform: perspective(420px) translateY(calc(var(--fan-y) - 5px)) rotate(var(--fan-rot)); }
  50% { transform: perspective(420px) translateY(calc(var(--fan-y) - 8px)) rotate(var(--fan-rot)); }
}
@keyframes iw-burn-shake-build-rec {
  0%, 100% { transform: perspective(420px) translateY(calc(var(--fan-y) - 3px)) rotate(var(--fan-rot)); }
  50% { transform: perspective(420px) translateY(calc(var(--fan-y) - 6px)) rotate(var(--fan-rot)); }
}
@keyframes iw-final-float-800 {
  0% { opacity: 0; transform: translate(-50%, -22%) scale(0.72); }
  16% { opacity: 1; transform: translate(-50%, -56%) scale(1.1); }
  30% { opacity: 1; transform: translate(-50%, -62%) scale(1); }
  74% { opacity: 1; transform: translate(-50%, -86%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -118%) scale(0.94); }
}
@keyframes iw-final-float-mega-800 {
  0% { opacity: 0; transform: translate(-50%, -18%) scale(0.68) rotate(-3deg); }
  14% { opacity: 1; transform: translate(-50%, -58%) scale(1.18) rotate(2deg); }
  22% { opacity: 1; transform: translate(-50%, -62%) scale(1.06) rotate(-1.5deg); }
  32% { opacity: 1; transform: translate(-50%, -68%) scale(1.03) rotate(0deg); }
  74% { opacity: 1; transform: translate(-50%, -94%) scale(1.02) rotate(0deg); }
  100% { opacity: 0; transform: translate(-50%, -128%) scale(0.95) rotate(0deg); }
}
@keyframes iw-cast-burst-expand {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.46); }
  18% { opacity: 0.98; transform: translate(-50%, -50%) scale(1.05); }
  54% { opacity: 0.92; transform: translate(-50%, -50%) scale(1.1); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(1.28); }
}
@media (prefers-reduced-motion: reduce) {
  .iw-cast-burst-emblem {
    animation-duration: 380ms !important;
  }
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
