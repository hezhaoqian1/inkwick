import { describe, expect, it } from 'vitest';
import {
  ALL_ARENA_MAP_IDS,
  ARENA_MAPS,
  DEFAULT_ARENA_CONFIG,
  DEFAULT_ARENA_MAP_ID,
  INK_SEA_LORD_INSET_P3,
  SHALLOW_INK_SPEED_MULT,
  WINDING_PAVILION_ARENA_CONFIG,
  findSafePointClearOfObstacles,
  getArenaMapConfig,
  getTerrainMoveSpeedMult,
  hitsBlockingObstacle,
  isFlyingEnemyKind,
  isValidArenaMapId,
  normalizeArenaMapId,
  resolveCircleObstacleCollision,
  segmentIntersectsBlockingObstacle,
} from '../src/sim/combat';

describe('Arena Maps — Map #2 「曲水墨庭」(winding_pavilion) & Classic Courtyard', () => {
  it('exposes complete map metadata, preserves exact courtyard baseline, and validates map IDs safely', () => {
    expect(ALL_ARENA_MAP_IDS).toEqual(['courtyard', 'winding_pavilion']);
    expect(DEFAULT_ARENA_MAP_ID).toBe('courtyard');

    const courtyard = getArenaMapConfig('courtyard');
    expect(courtyard).toBe(DEFAULT_ARENA_CONFIG);
    expect(courtyard.width).toBe(1600);
    expect(courtyard.height).toBe(1200);
    expect(courtyard.wallInset).toBe(48);
    expect(courtyard.obstacles).toBeUndefined();
    expect(courtyard.terrainZones).toBeUndefined();

    const pavilion = getArenaMapConfig('winding_pavilion');
    expect(pavilion).toBe(WINDING_PAVILION_ARENA_CONFIG);
    expect(pavilion.width).toBe(1840);
    expect(pavilion.height).toBe(1080);
    expect(pavilion.obstacles?.length).toBe(4);
    expect(pavilion.terrainZones?.length).toBe(4);
    expect(pavilion.bridges?.length).toBe(2);

    expect(ARENA_MAPS.courtyard.nameZh).toBe('宣纸古庭');
    expect(ARENA_MAPS.winding_pavilion.nameZh).toBe('曲水墨庭');
    expect(isValidArenaMapId('courtyard')).toBe(true);
    expect(isValidArenaMapId('winding_pavilion')).toBe(true);
    expect(isValidArenaMapId('unknown_map')).toBe(false);
    expect(normalizeArenaMapId('winding_pavilion')).toBe('winding_pavilion');
    expect(normalizeArenaMapId('bad')).toBe('courtyard');
    expect(normalizeArenaMapId(undefined)).toBe('courtyard');
  });

  it('guarantees fair navigation lanes, Boss N20 P3 inset safety, and dry central bridges on winding_pavilion', () => {
    const arena = WINDING_PAVILION_ARENA_CONFIG;
    const obstacles = arena.obstacles!;
    const cx = arena.width * 0.5;
    const cy = arena.height * 0.5;

    // Every stone pillar must sit strictly inside even N20 Phase 3 max ink-sea safe inset (270px)
    const n20SafeMinX = arena.wallInset + INK_SEA_LORD_INSET_P3;
    const n20SafeMaxX = arena.width - arena.wallInset - INK_SEA_LORD_INSET_P3;
    const n20SafeMinY = arena.wallInset + INK_SEA_LORD_INSET_P3;
    const n20SafeMaxY = arena.height - arena.wallInset - INK_SEA_LORD_INSET_P3;

    for (const obs of obstacles) {
      expect(obs.x - obs.radius).toBeGreaterThanOrEqual(n20SafeMinX);
      expect(obs.x + obs.radius).toBeLessThanOrEqual(n20SafeMaxX);
      expect(obs.y - obs.radius).toBeGreaterThanOrEqual(n20SafeMinY);
      expect(obs.y + obs.radius).toBeLessThanOrEqual(n20SafeMaxY);

      // Center spawn & N14 Boss orbit clearance (>= 340px center-to-pillar)
      expect(Math.hypot(obs.x - cx, obs.y - cy)).toBeGreaterThanOrEqual(340);

      // Generous outer wall clearance (>= 200px)
      expect(obs.x - obs.radius - arena.wallInset).toBeGreaterThanOrEqual(200);
      expect(arena.width - arena.wallInset - (obs.x + obs.radius)).toBeGreaterThanOrEqual(200);
      expect(obs.y - obs.radius - arena.wallInset).toBeGreaterThanOrEqual(200);
      expect(arena.height - arena.wallInset - (obs.y + obs.radius)).toBeGreaterThanOrEqual(200);
    }

    // Generous pillar-to-pillar lane width (>= 260px)
    for (let i = 0; i < obstacles.length; i++) {
      for (let j = i + 1; j < obstacles.length; j++) {
        const a = obstacles[i]!;
        const b = obstacles[j]!;
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius;
        expect(gap).toBeGreaterThanOrEqual(260);
      }
    }

    // Central plaza and both stone bridges are 100% dry full-speed ground
    expect(getTerrainMoveSpeedMult(cx, cy, arena)).toBe(1);
    expect(getTerrainMoveSpeedMult(920, 160, arena)).toBe(1); // North stone bridge
    expect(getTerrainMoveSpeedMult(920, 920, arena)).toBe(1); // South stone bridge

    // Flanking shallow ink channels slow grounded walkers to 0.78x, while dashing / flying / Bosses ignore drag
    expect(getTerrainMoveSpeedMult(450, 160, arena)).toBeCloseTo(SHALLOW_INK_SPEED_MULT, 5);
    expect(getTerrainMoveSpeedMult(1350, 920, arena)).toBeCloseTo(SHALLOW_INK_SPEED_MULT, 5);
    expect(getTerrainMoveSpeedMult(450, 160, arena, { isDashing: true })).toBe(1);
    expect(getTerrainMoveSpeedMult(450, 160, arena, { isFlying: true })).toBe(1);
    expect(getTerrainMoveSpeedMult(450, 160, arena, { isBoss: true })).toBe(1);
    expect(isFlyingEnemyKind('crow_flock')).toBe(true);
    expect(isFlyingEnemyKind('paper_kite')).toBe(true);
    expect(isFlyingEnemyKind('ink_spirit')).toBe(false);

    // Classic courtyard fast-path always returns 1.0
    expect(getTerrainMoveSpeedMult(450, 160, DEFAULT_ARENA_CONFIG)).toBe(1);
  });

  it('resolves smooth circle-obstacle pushout, exact-center overlap, swept bullet interception, and safe spawning', () => {
    const arena = WINDING_PAVILION_ARENA_CONFIG;
    const nw = arena.obstacles![0]!;

    // 1) Zero-op fast path on courtyard
    const courtyardEnt = { x: nw.x, y: nw.y };
    expect(resolveCircleObstacleCollision(courtyardEnt, 16, DEFAULT_ARENA_CONFIG)).toBe(false);
    expect(courtyardEnt).toEqual({ x: nw.x, y: nw.y });

    // 2) Overlapping entity is pushed cleanly outside pillar along radial normal
    const ent = { x: nw.x + 12, y: nw.y - 8 };
    expect(resolveCircleObstacleCollision(ent, 16, arena)).toBe(true);
    expect(Math.hypot(ent.x - nw.x, ent.y - nw.y)).toBeGreaterThanOrEqual(nw.radius + 16 - 1e-4);

    // 3) Exact center overlap resolves deterministically without NaN
    const exactCenter = { x: nw.x, y: nw.y };
    expect(resolveCircleObstacleCollision(exactCenter, 16, arena)).toBe(true);
    expect(Number.isFinite(exactCenter.x) && Number.isFinite(exactCenter.y)).toBe(true);
    expect(Math.hypot(exactCenter.x - nw.x, exactCenter.y - nw.y)).toBeGreaterThanOrEqual(
      nw.radius + 16 - 1e-4,
    );

    // 4) Enemy projectile point & swept segment interception
    expect(hitsBlockingObstacle(nw.x + nw.radius + 4, nw.y, 6, arena)?.id).toBe('pillar_nw');
    expect(hitsBlockingObstacle(920, 540, 6, arena)).toBeNull();
    expect(
      segmentIntersectsBlockingObstacle(nw.x - 100, nw.y, nw.x + 100, nw.y, 6, arena)?.id,
    ).toBe('pillar_nw');
    expect(
      segmentIntersectsBlockingObstacle(920, 200, 920, 880, 6, arena),
    ).toBeNull();

    // 5) Safe point helper pushes pillar-center & out-of-bounds coords cleanly inside playable clear space
    const safeFromPillar = findSafePointClearOfObstacles(nw.x, nw.y, 24, arena);
    expect(Math.hypot(safeFromPillar.x - nw.x, safeFromPillar.y - nw.y)).toBeGreaterThanOrEqual(
      nw.radius + 24 + 4 - 1e-4,
    );
    const safeFromOutside = findSafePointClearOfObstacles(-500, 9999, 20, arena);
    expect(safeFromOutside.x).toBeGreaterThanOrEqual(arena.wallInset + 20);
    expect(safeFromOutside.y).toBeLessThanOrEqual(arena.height - arena.wallInset - 20);
  });
});
