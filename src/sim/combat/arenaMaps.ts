import type { ArenaMapId, BossId, EnemyId } from '../contracts';
import {
  DEFAULT_ARENA_CONFIG,
  type ArenaBridgeVisual,
  type ArenaConfig,
  type ArenaObstacle,
  type ArenaTerrainZone,
} from './types';

export const DEFAULT_ARENA_MAP_ID: ArenaMapId = 'courtyard';

export const ALL_ARENA_MAP_IDS: readonly ArenaMapId[] = [
  'courtyard',
  'winding_pavilion',
  'bamboo_grove',
] as const;

export const SHALLOW_INK_SPEED_MULT = 0.78;
export const STONE_PILLAR_RADIUS_PX = 38;
export const FROST_GLAZE_SPEED_MULT = 1.18;
export const BAMBOO_CLUMP_RADIUS_PX = 30;

export interface ArenaMapMeta {
  readonly id: ArenaMapId;
  readonly nameZh: string;
  readonly subtitleZh: string;
  readonly tagsZh: readonly string[];
  readonly config: ArenaConfig;
}

const WINDING_PAVILION_OBSTACLES: readonly ArenaObstacle[] = [
  {
    id: 'pillar_nw',
    kind: 'stone_pillar',
    x: 570,
    y: 360,
    radius: STONE_PILLAR_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'pillar_ne',
    kind: 'stone_pillar',
    x: 1270,
    y: 360,
    radius: STONE_PILLAR_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'pillar_sw',
    kind: 'stone_pillar',
    x: 570,
    y: 720,
    radius: STONE_PILLAR_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'pillar_se',
    kind: 'stone_pillar',
    x: 1270,
    y: 720,
    radius: STONE_PILLAR_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
] as const;

const WINDING_PAVILION_TERRAIN_ZONES: readonly ArenaTerrainZone[] = [
  {
    id: 'stream_nw',
    kind: 'shallow_ink',
    x: 220,
    y: 120,
    width: 590,
    height: 84,
    speedMult: SHALLOW_INK_SPEED_MULT,
  },
  {
    id: 'stream_ne',
    kind: 'shallow_ink',
    x: 1030,
    y: 120,
    width: 590,
    height: 84,
    speedMult: SHALLOW_INK_SPEED_MULT,
  },
  {
    id: 'stream_sw',
    kind: 'shallow_ink',
    x: 220,
    y: 876,
    width: 590,
    height: 84,
    speedMult: SHALLOW_INK_SPEED_MULT,
  },
  {
    id: 'stream_se',
    kind: 'shallow_ink',
    x: 1030,
    y: 876,
    width: 590,
    height: 84,
    speedMult: SHALLOW_INK_SPEED_MULT,
  },
] as const;

const WINDING_PAVILION_BRIDGES: readonly ArenaBridgeVisual[] = [
  {
    id: 'bridge_north',
    x: 810,
    y: 112,
    width: 220,
    height: 100,
    orientation: 'vertical',
  },
  {
    id: 'bridge_south',
    x: 810,
    y: 868,
    width: 220,
    height: 100,
    orientation: 'vertical',
  },
] as const;

export const WINDING_PAVILION_ARENA_CONFIG: ArenaConfig = {
  id: 'winding_pavilion',
  width: 1840,
  height: 1080,
  wallInset: 48,
  obstacles: WINDING_PAVILION_OBSTACLES,
  terrainZones: WINDING_PAVILION_TERRAIN_ZONES,
  bridges: WINDING_PAVILION_BRIDGES,
};

const BAMBOO_GROVE_OBSTACLES: readonly ArenaObstacle[] = [
  {
    id: 'bamboo_nw',
    kind: 'bamboo_clump',
    x: 550,
    y: 370,
    radius: BAMBOO_CLUMP_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'bamboo_ne',
    kind: 'bamboo_clump',
    x: 1170,
    y: 370,
    radius: BAMBOO_CLUMP_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'bamboo_w',
    kind: 'bamboo_clump',
    x: 376,
    y: 640,
    radius: BAMBOO_CLUMP_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'bamboo_e',
    kind: 'bamboo_clump',
    x: 1344,
    y: 640,
    radius: BAMBOO_CLUMP_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'bamboo_sw',
    kind: 'bamboo_clump',
    x: 550,
    y: 910,
    radius: BAMBOO_CLUMP_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
  {
    id: 'bamboo_se',
    kind: 'bamboo_clump',
    x: 1170,
    y: 910,
    radius: BAMBOO_CLUMP_RADIUS_PX,
    blocksEnemyProjectiles: true,
  },
] as const;

const BAMBOO_GROVE_TERRAIN_ZONES: readonly ArenaTerrainZone[] = [
  {
    id: 'frost_west',
    kind: 'frost_glaze',
    x: 136,
    y: 240,
    width: 112,
    height: 800,
    speedMult: FROST_GLAZE_SPEED_MULT,
  },
  {
    id: 'frost_east',
    kind: 'frost_glaze',
    x: 1472,
    y: 240,
    width: 112,
    height: 800,
    speedMult: FROST_GLAZE_SPEED_MULT,
  },
  {
    id: 'frost_north',
    kind: 'frost_glaze',
    x: 640,
    y: 120,
    width: 440,
    height: 92,
    speedMult: FROST_GLAZE_SPEED_MULT,
  },
  {
    id: 'frost_south',
    kind: 'frost_glaze',
    x: 640,
    y: 1068,
    width: 440,
    height: 92,
    speedMult: FROST_GLAZE_SPEED_MULT,
  },
] as const;

export const BAMBOO_GROVE_ARENA_CONFIG: ArenaConfig = {
  id: 'bamboo_grove',
  width: 1720,
  height: 1280,
  wallInset: 48,
  obstacles: BAMBOO_GROVE_OBSTACLES,
  terrainZones: BAMBOO_GROVE_TERRAIN_ZONES,
};

export const ARENA_MAPS: Readonly<Record<ArenaMapId, ArenaMapMeta>> = {
  courtyard: {
    id: 'courtyard',
    nameZh: '宣纸古庭',
    subtitleZh: '开阔方庭 · 无遮拦经典走位场',
    tagsZh: ['1600×1200', '开阔走位', '标准基准'],
    config: DEFAULT_ARENA_CONFIG,
  },
  winding_pavilion: {
    id: 'winding_pavilion',
    nameZh: '曲水墨庭',
    subtitleZh: '宽卷回廊 · 四灯柱掩体挡敌弹 · 南北曲水涉浅缓行',
    tagsZh: ['1840×1080', '灯柱挡弹', '曲水石桥'],
    config: WINDING_PAVILION_ARENA_CONFIG,
  },
  bamboo_grove: {
    id: 'bamboo_grove',
    nameZh: '墨竹寒庭',
    subtitleZh: '竹影寒庭 · 六簇墨竹挡弹 · 霜径踏冰疾行',
    tagsZh: ['1720×1280', '墨竹挡弹', '霜径疾行'],
    config: BAMBOO_GROVE_ARENA_CONFIG,
  },
};

export function isValidArenaMapId(value: unknown): value is ArenaMapId {
  return value === 'courtyard' || value === 'winding_pavilion' || value === 'bamboo_grove';
}

export function normalizeArenaMapId(value: unknown): ArenaMapId {
  return isValidArenaMapId(value) ? value : DEFAULT_ARENA_MAP_ID;
}

export function getArenaMapConfig(mapId?: ArenaMapId): ArenaConfig {
  return ARENA_MAPS[normalizeArenaMapId(mapId)].config;
}

export function isFlyingEnemyKind(kind: EnemyId | BossId): boolean {
  return kind === 'crow_flock' || kind === 'paper_kite' || kind === 'folding_fan';
}

function clampCoord(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  if (min > max) return (min + max) * 0.5;
  return v < min ? min : v > max ? max : v;
}

/**
 * Resolve circle-vs-solid-obstacle overlap smoothly in place (up to 2 relaxation passes),
 * then clamp inside the playable arena walls.
 * Zero-cost fast path on maps without obstacles (`courtyard`).
 */
export function resolveCircleObstacleCollision(
  entity: { x: number; y: number },
  entityRadius: number,
  arena: ArenaConfig,
): boolean {
  const obstacles = arena.obstacles;
  if (!obstacles || obstacles.length === 0) return false;

  const r = Number.isFinite(entityRadius) && entityRadius > 0 ? entityRadius : 0;
  const minX = arena.wallInset + r;
  const maxX = arena.width - arena.wallInset - r;
  const minY = arena.wallInset + r;
  const maxY = arena.height - arena.wallInset - r;
  if (!Number.isFinite(entity.x) || !Number.isFinite(entity.y)) {
    entity.x = clampCoord(entity.x, minX, maxX);
    entity.y = clampCoord(entity.y, minY, maxY);
  }

  let collided = false;
  for (let pass = 0; pass < 2; pass++) {
    let passHit = false;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i]!;
      const minDist = obs.radius + r;
      const dx = entity.x - obs.x;
      const dy = entity.y - obs.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDist * minDist) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = minDist - dist;
          entity.x += (dx / dist) * push;
          entity.y += (dy / dist) * push;
        } else {
          // Deterministic fallback when spawned at exact obstacle center
          entity.x = obs.x + minDist;
        }
        collided = true;
        passHit = true;
      }
    }
    if (!passHit) break;
    entity.x = clampCoord(entity.x, minX, maxX);
    entity.y = clampCoord(entity.y, minY, maxY);
  }
  return collided;
}

/**
 * Returns the first solid blocking obstacle hit by a circle projectile at `(x, y)` with `radius`,
 * or `null` if clear.
 */
export function hitsBlockingObstacle(
  x: number,
  y: number,
  radius: number,
  arena: ArenaConfig,
): ArenaObstacle | null {
  const obstacles = arena.obstacles;
  if (!obstacles || obstacles.length === 0) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const r = Number.isFinite(radius) && radius > 0 ? radius : 0;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]!;
    if (!obs.blocksEnemyProjectiles) continue;
    const hitR = obs.radius + r;
    const dx = x - obs.x;
    const dy = y - obs.y;
    if (dx * dx + dy * dy <= hitR * hitR) {
      return obs;
    }
  }
  return null;
}

/**
 * Returns the nearest solid blocking obstacle intersected by the segment `(x1, y1) -> (x2, y2)`
 * expanded by `padRadius`, or `null` if clear (used for swept projectile checks & line-of-sight tests).
 */
export function segmentIntersectsBlockingObstacle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  padRadius: number,
  arena: ArenaConfig,
): ArenaObstacle | null {
  const obstacles = arena.obstacles;
  if (!obstacles || obstacles.length === 0) return null;
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return null;
  }
  const pad = Number.isFinite(padRadius) && padRadius > 0 ? padRadius : 0;
  const segX = x2 - x1;
  const segY = y2 - y1;
  const segLenSq = segX * segX + segY * segY;

  let bestObs: ArenaObstacle | null = null;
  let bestT = Number.POSITIVE_INFINITY;
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]!;
    if (!obs.blocksEnemyProjectiles) continue;
    const hitR = obs.radius + pad;
    let t = 0;
    if (segLenSq > 1e-8) {
      t = ((obs.x - x1) * segX + (obs.y - y1) * segY) / segLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const cx = x1 + segX * t;
    const cy = y1 + segY * t;
    const dx = obs.x - cx;
    const dy = obs.y - cy;
    if (dx * dx + dy * dy <= hitR * hitR && t < bestT) {
      bestT = t;
      bestObs = obs;
    }
  }
  return bestObs;
}

export interface TerrainSpeedOptions {
  readonly isFlying?: boolean;
  readonly isBoss?: boolean;
  readonly isDashing?: boolean;
}

/**
 * Returns the first active ground terrain zone containing `(x, y)` for the querying unit,
 * or `null` on dry ground, bridges, dashing, flying enemies, Bosses, or maps with no zones.
 */
export function getTerrainZoneAt(
  x: number,
  y: number,
  arena: ArenaConfig,
  opts?: TerrainSpeedOptions,
): ArenaTerrainZone | null {
  const zones = arena.terrainZones;
  if (!zones || zones.length === 0) return null;
  if (opts?.isFlying || opts?.isBoss || opts?.isDashing) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i]!;
    if (x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height) {
      return z;
    }
  }
  return null;
}

/**
 * Returns the terrain movement speed multiplier at `(x, y)` (1.0 on dry ground, bridges,
 * dashing, flying enemies, Bosses, or maps with no terrain zones; 0.78 inside shallow ink
 * streams; 1.18 on frost-glaze speed lanes).
 */
export function getTerrainMoveSpeedMult(
  x: number,
  y: number,
  arena: ArenaConfig,
  opts?: TerrainSpeedOptions,
): number {
  const zones = arena.terrainZones;
  if (!zones || zones.length === 0) return 1;
  if (opts?.isFlying || opts?.isBoss || opts?.isDashing) return 1;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 1;

  let mult = 1;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i]!;
    if (x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height) {
      if (Number.isFinite(z.speedMult) && z.speedMult > 0) {
        mult *= z.speedMult;
      }
    }
  }
  return mult;
}

export interface SafePointBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/**
 * Clamps `(x, y)` inside playable arena walls (or explicit asymmetric bounds) AND pushes clear
 * of every solid obstacle by `obstacle.radius + clearanceRadius + 4px`, ensuring beacons,
 * enemies, drops, and stakes never spawn embedded inside a stone pillar or outside HUD margins.
 */
export function findSafePointClearOfObstacles(
  x: number,
  y: number,
  clearanceRadius: number,
  arena: ArenaConfig,
  boundsOrWallMargin?: number | SafePointBounds,
): { x: number; y: number } {
  const r = Number.isFinite(clearanceRadius) && clearanceRadius > 0 ? clearanceRadius : 0;
  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;
  if (typeof boundsOrWallMargin === 'object' && boundsOrWallMargin !== null) {
    minX = Math.max(arena.wallInset, boundsOrWallMargin.minX);
    maxX = Math.min(arena.width - arena.wallInset, boundsOrWallMargin.maxX);
    minY = Math.max(arena.wallInset, boundsOrWallMargin.minY);
    maxY = Math.min(arena.height - arena.wallInset, boundsOrWallMargin.maxY);
  } else {
    const wallMargin =
      boundsOrWallMargin !== undefined && Number.isFinite(boundsOrWallMargin)
        ? Math.max(arena.wallInset, boundsOrWallMargin)
        : arena.wallInset + r;
    minX = wallMargin;
    maxX = arena.width - wallMargin;
    minY = wallMargin;
    maxY = arena.height - wallMargin;
  }

  const pt = {
    x: clampCoord(x, minX, maxX),
    y: clampCoord(y, minY, maxY),
  };

  const obstacles = arena.obstacles;
  if (!obstacles || obstacles.length === 0) {
    return pt;
  }

  const paddedClearance = r + 4;
  const centerX = arena.width * 0.5;
  const centerY = arena.height * 0.5;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i]!;
      const minDist = obs.radius + paddedClearance;
      const dx = pt.x - obs.x;
      const dy = pt.y - obs.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDist * minDist) {
        let candX: number;
        let candY: number;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          candX = clampCoord(obs.x + (dx / dist) * minDist, minX, maxX);
          candY = clampCoord(obs.y + (dy / dist) * minDist, minY, maxY);
        } else {
          const toCx = centerX - obs.x;
          const toCy = centerY - obs.y;
          const cLen = Math.hypot(toCx, toCy);
          candX = clampCoord(
            cLen > 1e-6 ? obs.x + (toCx / cLen) * minDist : obs.x + minDist,
            minX,
            maxX,
          );
          candY = clampCoord(
            cLen > 1e-6 ? obs.y + (toCy / cLen) * minDist : obs.y,
            minY,
            maxY,
          );
        }

        // If wall/HUD-bound clamping pushed the radial candidate back inside the obstacle,
        // redirect along deterministic escape spokes (toward center, then cardinal directions).
        if (Math.hypot(candX - obs.x, candY - obs.y) < minDist - 1e-3) {
          const toCx = centerX - obs.x;
          const toCy = centerY - obs.y;
          const cLen = Math.hypot(toCx, toCy);
          const dirs: readonly [number, number][] = [
            cLen > 1e-6 ? [toCx / cLen, toCy / cLen] : [1, 0],
            [0, -1],
            [1, 0],
            [-1, 0],
            [0, 1],
          ];
          let bestDist = Math.hypot(candX - obs.x, candY - obs.y);
          for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
            const [ux, uy] = dirs[dIdx]!;
            const ex = clampCoord(obs.x + ux * minDist, minX, maxX);
            const ey = clampCoord(obs.y + uy * minDist, minY, maxY);
            const ed = Math.hypot(ex - obs.x, ey - obs.y);
            if (ed > bestDist) {
              bestDist = ed;
              candX = ex;
              candY = ey;
              if (ed >= minDist - 1e-3) break;
            }
          }
        }

        pt.x = candX;
        pt.y = candY;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return pt;
}
