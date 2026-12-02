import { describe, expect, it } from 'vitest';
import {
  ALL_ARENA_MAP_IDS,
  ARENA_MAPS,
  CombatSim,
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
import {
  ReplayPlayer,
  ReplayRecorder,
  parseReplay,
  serializeReplay,
} from '../src/sim/core';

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

  it('enforces smooth pillar collision, shallow-ink wading slowdown (bypassed by dash/bridge/flyers), and enemy bullet cover in CombatSim', () => {
    const sim = new CombatSim({
      seed: 'wp-sim-physics-v1',
      arenaMapId: 'winding_pavilion',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
    });
    const arena = sim.arena;
    expect(arena.id).toBe('winding_pavilion');
    expect(arena.width).toBe(1840);
    expect(arena.height).toBe(1080);

    const nw = arena.obstacles![0]!;
    const playerInternal = (sim as unknown as { player: { x: number; y: number; radius: number; hp: number } }).player;

    // 1) Driving directly into NW stone pillar never penetrates obstacle radius
    playerInternal.x = nw.x - nw.radius - playerInternal.radius - 12;
    playerInternal.y = nw.y + 4;
    for (let t = 0; t < 45; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
      const dist = Math.hypot(playerInternal.x - nw.x, playerInternal.y - nw.y);
      expect(dist).toBeGreaterThanOrEqual(nw.radius + playerInternal.radius - 0.05);
    }

    // 2) Shallow ink stream slows grounded player walking to ~0.78x vs dry stone bridge, while dash ignores drag
    playerInternal.x = 450;
    playerInternal.y = 160; // inside stream_nw
    const startWaterX = playerInternal.x;
    for (let t = 0; t < 20; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
    }
    const waterDist = playerInternal.x - startWaterX;

    playerInternal.x = 900;
    playerInternal.y = 160; // dry North Stone Bridge
    const startBridgeX = playerInternal.x;
    for (let t = 0; t < 20; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
    }
    const bridgeDist = playerInternal.x - startBridgeX;
    expect(waterDist / bridgeDist).toBeCloseTo(SHALLOW_INK_SPEED_MULT, 2);

    // Dash inside shallow ink matches dry-ground dash speed 1:1 (zero wading drag while dashing)
    playerInternal.x = 300;
    playerInternal.y = 160;
    const dashWaterStart = playerInternal.x;
    sim.step({ moveX: 1, moveY: 0, dash: true });
    for (let t = 0; t < 8; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
    }
    const dashWaterDist = playerInternal.x - dashWaterStart;
    // Let dash finish before comparing an identical 9-tick dash on dry central ground
    for (let t = 0; t < 10; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    playerInternal.x = 700;
    playerInternal.y = 540;
    const dashDryStart = playerInternal.x;
    sim.step({ moveX: 1, moveY: 0, dash: true });
    for (let t = 0; t < 8; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
    }
    const dashDryDist = playerInternal.x - dashDryStart;
    expect(dashWaterDist).toBeCloseTo(dashDryDist, 4);

    // Grounded ink_spirit is slowed to 0.78x in shallow_ink while flying paper_kite glides at full speed
    playerInternal.x = 1050;
    playerInternal.y = 160;
    const walkerWater = sim.spawnEnemy('ink_spirit', 350, 160, false);
    const walkerDry = sim.spawnEnemy('ink_spirit', 350, 540, false);
    const flyerWater = sim.spawnEnemy('paper_kite', 500, 160, false);
    const flyerDry = sim.spawnEnemy('paper_kite', 500, 540, false);
    sim.step({ moveX: 0, moveY: 0, dash: false });
    const walkerWaterSpd = Math.hypot(walkerWater.vx, walkerWater.vy);
    const walkerDrySpd = Math.hypot(walkerDry.vx, walkerDry.vy);
    const flyerWaterSpd = Math.hypot(flyerWater.vx, flyerWater.vy);
    const flyerDrySpd = Math.hypot(flyerDry.vx, flyerDry.vy);
    expect(walkerWaterSpd / Math.max(1e-6, walkerDrySpd)).toBeCloseTo(
      SHALLOW_INK_SPEED_MULT,
      3,
    );
    expect(flyerWaterSpd).toBeGreaterThan(0);
    expect(flyerWaterSpd).toBeCloseTo(flyerDrySpd, 3);

    // 3) Enemy projectile aimed straight through pillar_nw is intercepted with 'pillar_block' shockwave, protecting player behind cover
    const hpBefore = playerInternal.hp;
    playerInternal.x = nw.x + nw.radius + 45;
    playerInternal.y = nw.y;
    const spawnProjectile = (
      sim as unknown as {
        spawnProjectile: (p: {
          owner: 'player' | 'enemy';
          x: number;
          y: number;
          vx: number;
          vy: number;
          radius: number;
          damage: number;
          pierceLeft: number;
          bouncesLeft: number;
          lifetime: number;
          knockback: number;
          critChance: number;
          critMult: number;
        }) => void;
      }
    ).spawnProjectile.bind(sim);
    spawnProjectile({
      owner: 'enemy',
      x: nw.x - nw.radius - 36,
      y: nw.y,
      vx: 360,
      vy: 0,
      radius: 7,
      damage: 25,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    let sawPillarBlock = false;
    for (let t = 0; t < 25; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
      const snap = sim.getSnapshot();
      if (snap.shockwaves.some((sw) => sw.kind === 'pillar_block')) {
        sawPillarBlock = true;
      }
    }
    expect(sawPillarBlock).toBe(true);
    expect(playerInternal.hp).toBe(hpBefore);

    // 4) Player projectile passes UNBLOCKED over stone pillars (symmetric cover never frustrates player fire)
    const targetEnemy = sim.spawnEnemy('ink_spirit', nw.x + nw.radius + 55, nw.y, false);
    const enemyHpBefore = targetEnemy.hp;
    spawnProjectile({
      owner: 'player',
      x: nw.x - nw.radius - 30,
      y: nw.y,
      vx: 420,
      vy: 0,
      radius: 8,
      damage: 40,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    for (let t = 0; t < 25; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(targetEnemy.hp).toBeLessThan(enemyHpBefore);

    // 5) Grounded enemy spawned at pillar center is pushed safely clear of obstacle
    const spawned = sim.spawnEnemy('ink_spirit', nw.x, nw.y, false);
    expect(Math.hypot(spawned.x - nw.x, spawned.y - nw.y)).toBeGreaterThanOrEqual(
      nw.radius + spawned.radius,
    );
  });

  it('preserves dual-lantern >= 260px separation, asymmetric HUD south-wall clearance, Boss push pillar safety, and exact courtyard zero drift', () => {
    const arena = WINDING_PAVILION_ARENA_CONFIG;
    const sw = arena.obstacles![2]!; // (570, 720), r=38

    // 1) Asymmetric tight south-wall maxY still guarantees BOTH y <= maxY AND obstacle clearance
    const tightBounds = { minX: 218, maxX: 1622, minY: 213, maxY: 790 };
    const safeTight = findSafePointClearOfObstacles(sw.x, sw.y + 20, 45, arena, tightBounds);
    expect(safeTight.y).toBeLessThanOrEqual(tightBounds.maxY);
    expect(safeTight.y).toBeGreaterThanOrEqual(tightBounds.minY);
    expect(Math.hypot(safeTight.x - sw.x, safeTight.y - sw.y)).toBeGreaterThanOrEqual(
      sw.radius + 45 + 4 - 0.1,
    );

    // 2) Night 8 dual lanterns near NW pillar preserve >= 260px pair separation, y <= maxY, and obstacle clearance
    const simN8 = new CombatSim({
      seed: 'wp-dual-sep-v1',
      night: 8,
      arenaMapId: 'winding_pavilion',
      walkerId: 'lantern_bearer',
    });
    const pN8 = (simN8 as unknown as { player: { x: number; y: number; hp: number; maxHp: number } }).player;
    pN8.x = 570;
    pN8.y = 148;
    for (let t = 0; t < 24 * 60; t++) {
      pN8.hp = pN8.maxHp;
      pN8.x = 570;
      pN8.y = 148;
      simN8.step({ moveX: 0, moveY: 0, dash: false });
      const dual = simN8.getSnapshot().midgameDualLanterns;
      if (dual && dual.active.length === 2) {
        const [a, b] = dual.active;
        expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeGreaterThanOrEqual(260 - 0.5);
        const maxY = arena.height - arena.wallInset - 220;
        expect(a!.y).toBeLessThanOrEqual(maxY);
        expect(b!.y).toBeLessThanOrEqual(maxY);
        for (const obs of arena.obstacles!) {
          expect(Math.hypot(a!.x - obs.x, a!.y - obs.y)).toBeGreaterThanOrEqual(obs.radius + 40);
          expect(Math.hypot(b!.x - obs.x, b!.y - obs.y)).toBeGreaterThanOrEqual(obs.radius + 40);
        }
        break;
      }
    }
    expect(simN8.getSnapshot().midgameDualLanterns?.active.length).toBe(2);

    // 3) Night 20 Boss Ink Sea Lord fight keeps player pushed outside stone pillars after every tick
    const simN20 = new CombatSim({
      seed: 'wp-boss-push-v1',
      night: 20,
      arenaMapId: 'winding_pavilion',
      walkerId: 'lantern_bearer',
    });
    const pN20 = (simN20 as unknown as { player: { x: number; y: number; radius: number; hp: number; maxHp: number } }).player;
    pN20.x = 570 - 54;
    pN20.y = 360;
    for (let t = 0; t < 180; t++) {
      pN20.hp = pN20.maxHp;
      simN20.step({ moveX: 0, moveY: 0, dash: false });
      for (const obs of arena.obstacles!) {
        expect(Math.hypot(pN20.x - obs.x, pN20.y - obs.y)).toBeGreaterThanOrEqual(
          obs.radius + pN20.radius - 0.05,
        );
      }
    }

    // 4) Omitting arenaMapId vs explicitly passing 'courtyard' yields 100% bit-identical stateHash
    const simOmitted = new CombatSim({ seed: 'courtyard-parity-v1', walkerId: 'lantern_bearer' });
    const simExplicit = new CombatSim({
      seed: 'courtyard-parity-v1',
      walkerId: 'lantern_bearer',
      arenaMapId: 'courtyard',
    });
    for (let t = 0; t < 180; t++) {
      const inp = { moveX: t % 60 < 30 ? 1 : -1, moveY: 0.4, dash: t === 45 };
      simOmitted.step(inp);
      simExplicit.step(inp);
    }
    expect(simExplicit.getStateHash()).toBe(simOmitted.getStateHash());
  });

  it('round-trips winding_pavilion through Replay JSON with 100% bit-identical stateHash and omits default courtyard mapId', () => {
    const seed = 'wp-replay-det-v1';
    const live = new CombatSim({
      seed,
      walkerId: 'formation_master',
      arenaMapId: 'winding_pavilion',
    });
    const recorder = new ReplayRecorder(seed, 'formation_master', {
      arenaMapId: 'winding_pavilion',
    });

    for (let t = 0; t < 240; t++) {
      const input = {
        moveX: t < 80 ? -1 : t < 160 ? 0.6 : 1,
        moveY: t < 120 ? -0.7 : 0.7,
        dash: t === 30 || t === 140,
      };
      recorder.record(live.getTick() + 1, input);
      live.step(input);
    }
    const liveHash = live.getStateHash();
    const json = serializeReplay(recorder.snapshot());
    expect(json).toContain('"arenaMapId":"winding_pavilion"');

    const parsed = parseReplay(json);
    expect(parsed.initialSetup?.arenaMapId).toBe('winding_pavilion');
    const replaySim = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      arenaMapId: parsed.initialSetup?.arenaMapId,
    });
    const player = new ReplayPlayer(parsed);
    for (let t = 1; t <= parsed.totalTicks; t++) {
      replaySim.step(player.getInputForTick(t));
    }
    expect(replaySim.getStateHash()).toBe(liveHash);

    // Default courtyard omits arenaMapId in serialized replay JSON (100% legacy compatibility)
    const courtyardRec = new ReplayRecorder('legacy-seed', 'lantern_bearer', {
      arenaMapId: 'courtyard',
    });
    const courtyardJson = serializeReplay(courtyardRec.snapshot());
    expect(courtyardJson).not.toContain('arenaMapId');

    // Invalid arenaMapId in Replay JSON is rejected cleanly
    expect(() =>
      parseReplay(json.replace('winding_pavilion', 'bogus_arena')),
    ).toThrow(/arenaMapId/i);
  });
});
