import { MAX_NIGHTS } from '../sim/contracts';

export interface NightBannerCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly isBoss: boolean;
  readonly isNight1: boolean;
}

const ZH_NUMERALS: readonly string[] = [
  '',
  '一',
  '二',
  '三',
  '四',
  '五',
  '六',
  '七',
  '八',
  '九',
  '十',
  '十一',
  '十二',
  '十三',
  '十四',
  '十五',
  '十六',
  '十七',
  '十八',
  '十九',
  '二十',
];

export const NIGHT_BANNER_DURATION_SEC = 2.4;

function clampNight(nightInput: number): number {
  if (!Number.isFinite(nightInput)) return 1;
  return Math.max(1, Math.min(MAX_NIGHTS, Math.floor(nightInput)));
}

function toChineseNightLabel(night: number): string {
  const num = ZH_NUMERALS[night];
  return num ? `第${num}夜` : `第${night}夜`;
}

/**
 * Pure Chinese calligraphic opening banner copy for every night (1–20),
 * giving Night 1 («初夜 · 引灯试锋») and Boss Nights (7 / 14 / 20) immediate ceremonial identity.
 */
export function formatNightBannerCopy(nightInput: number): NightBannerCopy {
  const night = clampNight(nightInput);
  if (night === 1) {
    return {
      title: '初夜 · 引灯试锋',
      subtitle: '暖金引灯阵亮起时，站圈或近距出成牌可瞬点清场并获墨滴',
      isBoss: false,
      isNight1: true,
    };
  }
  if (night === 7) {
    return {
      title: '第七夜 · 纸面判官',
      subtitle: '留心墨笔直斩与定罪红环，借走位破局',
      isBoss: true,
      isNight1: false,
    };
  }
  if (night === 14) {
    return {
      title: '第十四夜 · 千灯阁',
      subtitle: '规避四象灯阵与燃灯灼域，稳守阵脚',
      isBoss: true,
      isNight1: false,
    };
  }
  if (night === 20) {
    return {
      title: '第二十夜 · 墨海之主',
      subtitle: '三段墨潮合围庭院，破晓终战将启',
      isBoss: true,
      isNight1: false,
    };
  }
  if (night === 2) {
    return {
      title: '第二夜 · 纸鸢巡空',
      subtitle: '过夜生命已回满 · 远程纸鸢与鸦阵渐至，巧用成牌范围清场',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night === 3) {
    return {
      title: '第三夜 · 幽灯压境',
      subtitle: '过夜生命已回满 · 提防爆燃灯鬼，凑齐门派共鸣稳步推进',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night === 5) {
    return {
      title: '第五夜 · 聚墨阵眼',
      subtitle: '中段松烟阵眼将启 · 入圈或近距出成牌点亮，爆墨清场补墨抽牌',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night === 8) {
    return {
      title: '第八夜 · 双灯破劫',
      subtitle: '成牌破「反」精英 · 临爆斩灯鬼借火 · 中段破军与清街双灯二选一',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night === 10 || night === 11 || night === 13) {
    return {
      title: `${toChineseNightLabel(night)} · 双灯破劫`,
      subtitle: '中段破军灯与清街灯二选一点亮 · 破盾破反或清弹回闪按需抉择',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night === 9 || night === 12 || night === 16 || night === 18) {
    return {
      title: `${toChineseNightLabel(night)} · 聚墨阵眼`,
      subtitle: '松烟聚墨阵眼再临 · 入圈或近距出成牌点亮，清场补墨稳阵脚',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night <= 6) {
    return {
      title: `${toChineseNightLabel(night)} · 墨潮初涌`,
      subtitle: '精英渐现，把握成牌爆发与夜市构筑节奏',
      isBoss: false,
      isNight1: false,
    };
  }
  if (night <= 13) {
    return {
      title: `${toChineseNightLabel(night)} · 暗夜深潜`,
      subtitle: '夜深魔盛，借门派灯芯与高阶兵刃破阵',
      isBoss: false,
      isNight1: false,
    };
  }
  return {
    title: `${toChineseNightLabel(night)} · 终夜将临`,
    subtitle: '强敌环伺，凝聚成牌引擎直指破晓',
    isBoss: false,
    isNight1: false,
  };
}

/**
 * Smooth ceremonial alpha envelope over [0, durationSec]:
 * 0 -> 0.28s fade-in, 0.28 -> 1.75s hold at 1.0, 1.75 -> 2.4s fade-out.
 */
export function computeNightBannerAlpha(
  elapsedNightSec: number,
  durationSec = NIGHT_BANNER_DURATION_SEC,
): number {
  if (!Number.isFinite(elapsedNightSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return 0;
  }
  if (elapsedNightSec <= 0 || elapsedNightSec >= durationSec) {
    return 0;
  }
  const fadeInSec = Math.min(0.28, durationSec * 0.2);
  const fadeOutSec = Math.min(0.65, durationSec * 0.35);
  if (elapsedNightSec < fadeInSec) {
    return elapsedNightSec / fadeInSec;
  }
  const fadeOutStart = durationSec - fadeOutSec;
  if (elapsedNightSec > fadeOutStart) {
    return Math.max(0, (durationSec - elapsedNightSec) / fadeOutSec);
  }
  return 1;
}
