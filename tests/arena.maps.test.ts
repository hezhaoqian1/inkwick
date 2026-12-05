import { describe, expect, it } from 'vitest';
import {
  ALL_ARENA_MAP_IDS,
  ARENA_MAPS,
  BAMBOO_CLUMP_RADIUS_PX,
  BAMBOO_GROVE_ARENA_CONFIG,
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  DEFAULT_ARENA_MAP_ID,
  FROST_GLAZE_SPEED_MULT,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_INSET_P3,
  INK_SEA_LORD_KILL_INK_DROPS,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_KILL_INK_DROPS,
  SHALLOW_INK_SPEED_MULT,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_KILL_INK_DROPS,
  WINDING_PAVILION_ARENA_CONFIG,
  findSafePointClearOfObstacles,
  getArenaMapConfig,
  getEnemyInkDropKeepWeight,
  getEnemyInkDropSoftParams,
  getInkWellspringBonusInkDrops,
  getNightWaveSpec,
  getTerrainMoveSpeedMult,
  getTerrainZoneAt,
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
    expect(ALL_ARENA_MAP_IDS).toEqual(['courtyard', 'winding_pavilion', 'bamboo_grove']);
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

    const bamboo = getArenaMapConfig('bamboo_grove');
    expect(bamboo).toBe(BAMBOO_GROVE_ARENA_CONFIG);
    expect(bamboo.id).toBe('bamboo_grove');
    expect(bamboo.width).toBe(1720);
    expect(bamboo.height).toBe(1280);
    expect(bamboo.wallInset).toBe(48);
    expect(bamboo.obstacles?.length).toBe(6);
    expect(bamboo.terrainZones?.length).toBe(4);
    expect(bamboo.bridges).toBeUndefined();
    expect(BAMBOO_CLUMP_RADIUS_PX).toBe(30);
    expect(FROST_GLAZE_SPEED_MULT).toBe(1.18);
    for (const obs of bamboo.obstacles!) {
      expect(obs.kind).toBe('bamboo_clump');
      expect(obs.radius).toBe(BAMBOO_CLUMP_RADIUS_PX);
      expect(obs.blocksEnemyProjectiles).toBe(true);
    }
    for (const zone of bamboo.terrainZones!) {
      expect(zone.kind).toBe('frost_glaze');
      expect(zone.speedMult).toBe(FROST_GLAZE_SPEED_MULT);
    }

    expect(ARENA_MAPS.courtyard.nameZh).toBe('宣纸古庭');
    expect(ARENA_MAPS.winding_pavilion.nameZh).toBe('曲水墨庭');
    const bambooMeta = ARENA_MAPS.bamboo_grove;
    expect(bambooMeta.id).toBe('bamboo_grove');
    expect(bambooMeta.nameZh).toBe('墨竹寒庭');
    expect(bambooMeta.config).toBe(BAMBOO_GROVE_ARENA_CONFIG);
    expect(bambooMeta.subtitleZh).toMatch(/[\u4e00-\u9fff]/);
    expect(bambooMeta.subtitleZh).not.toMatch(/[A-Za-z]/);
    expect(bambooMeta.tagsZh.length).toBeGreaterThanOrEqual(3);
    expect(bambooMeta.tagsZh[0]).toBe('1720×1280');
    for (const tag of bambooMeta.tagsZh) {
      expect(tag).not.toMatch(/[A-Za-z]/);
    }
    expect(bambooMeta.tagsZh.some((tag) => /[\u4e00-\u9fff]/.test(tag))).toBe(true);

    expect(isValidArenaMapId('courtyard')).toBe(true);
    expect(isValidArenaMapId('winding_pavilion')).toBe(true);
    expect(isValidArenaMapId('bamboo_grove')).toBe(true);
    expect(isValidArenaMapId('unknown_map')).toBe(false);
    expect(normalizeArenaMapId('winding_pavilion')).toBe('winding_pavilion');
    expect(normalizeArenaMapId('bamboo_grove')).toBe('bamboo_grove');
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

describe('Arena Maps — Map #3 「墨竹寒庭」(bamboo_grove)', () => {
  it('satisfies geometry clearances, zero frost overlap, N7/N14/N20 Boss spawn safety, and N20 Phase 3 Ink Sea >= 60px corridor', () => {
    const arena = BAMBOO_GROVE_ARENA_CONFIG;
    const obstacles = arena.obstacles!;
    const zones = arena.terrainZones!;
    const cx = arena.width * 0.5;
    const cy = arena.height * 0.5;

    expect(cx).toBe(860);
    expect(cy).toBe(640);

    // Center spawn (860, 640) is 100% dry full-speed unobstructed ground
    expect(getTerrainMoveSpeedMult(cx, cy, arena)).toBe(1);
    expect(getTerrainZoneAt(cx, cy, arena)).toBeNull();
    expect(hitsBlockingObstacle(cx, cy, 16, arena)).toBeNull();

    // Every bamboo clump maintains >= 340px center clearance, >= 200px wall clearance, and raw N20 P3 inset containment
    const n20RawMinX = arena.wallInset + INK_SEA_LORD_INSET_P3;
    const n20RawMaxX = arena.width - arena.wallInset - INK_SEA_LORD_INSET_P3;
    const n20RawMinY = arena.wallInset + INK_SEA_LORD_INSET_P3;
    const n20RawMaxY = arena.height - arena.wallInset - INK_SEA_LORD_INSET_P3;

    for (const obs of obstacles) {
      expect(Math.hypot(obs.x - cx, obs.y - cy)).toBeGreaterThanOrEqual(340);

      expect(obs.x - obs.radius - arena.wallInset).toBeGreaterThanOrEqual(200);
      expect(arena.width - arena.wallInset - (obs.x + obs.radius)).toBeGreaterThanOrEqual(200);
      expect(obs.y - obs.radius - arena.wallInset).toBeGreaterThanOrEqual(200);
      expect(arena.height - arena.wallInset - (obs.y + obs.radius)).toBeGreaterThanOrEqual(200);

      expect(obs.x - obs.radius).toBeGreaterThanOrEqual(n20RawMinX);
      expect(obs.x + obs.radius).toBeLessThanOrEqual(n20RawMaxX);
      expect(obs.y - obs.radius).toBeGreaterThanOrEqual(n20RawMinY);
      expect(obs.y + obs.radius).toBeLessThanOrEqual(n20RawMaxY);
    }

    // Min edge-to-edge gap between any pair of bamboo clumps is >= 260px
    for (let i = 0; i < obstacles.length; i++) {
      for (let j = i + 1; j < obstacles.length; j++) {
        const a = obstacles[i]!;
        const b = obstacles[j]!;
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius;
        expect(gap).toBeGreaterThanOrEqual(260);
      }
    }

    // Zero circle-vs-AABB overlap between any bamboo clump and any frost_glaze terrain zone
    for (const obs of obstacles) {
      for (const z of zones) {
        const closestX = Math.max(z.x, Math.min(obs.x, z.x + z.width));
        const closestY = Math.max(z.y, Math.min(obs.y, z.y + z.height));
        expect(Math.hypot(obs.x - closestX, obs.y - closestY)).toBeGreaterThan(obs.radius);
      }
    }

    // Safe Boss spawn clearances for N7 (Paper Judge), N14 (Thousand Lantern Pavilion), and N20 (Ink Sea Lord)
    const bossCases = [
      { night: 7, bossId: PAPER_JUDGE_ID },
      { night: 14, bossId: THOUSAND_LANTERNS_ID },
      { night: 20, bossId: INK_SEA_LORD_ID },
    ] as const;
    for (const { night, bossId } of bossCases) {
      const bossSim = new CombatSim({
        seed: `bg-boss-spawn-n${night}`,
        night,
        arenaMapId: 'bamboo_grove',
        walkerId: 'lantern_bearer',
        startingWeapons: [],
      });
      const boss = bossSim.spawnBoss(bossId);
      expect(boss.x).toBeGreaterThanOrEqual(arena.wallInset + boss.radius);
      expect(boss.x).toBeLessThanOrEqual(arena.width - arena.wallInset - boss.radius);
      expect(boss.y).toBeGreaterThanOrEqual(arena.wallInset + boss.radius);
      expect(boss.y).toBeLessThanOrEqual(arena.height - arena.wallInset - boss.radius);
      for (const obs of obstacles) {
        expect(Math.hypot(boss.x - obs.x, boss.y - obs.y)).toBeGreaterThanOrEqual(
          obs.radius + boss.radius + 80,
        );
      }
    }

    // N20 Phase 3 Ink Sea encroachment clamps safely to preserve >= 60px outer walkable corridor around every bamboo clump
    const simN20 = new CombatSim({
      seed: 'bg-n20-p3-corridor-v1',
      night: 20,
      arenaMapId: 'bamboo_grove',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
    });
    const pN20 = (
      simN20 as unknown as {
        player: {
          x: number;
          y: number;
          radius: number;
          hp: number;
          maxHp: number;
          invulnTimer: number;
        };
      }
    ).player;
    const n20Boss = simN20.spawnBoss(INK_SEA_LORD_ID);

    // Phase 1 -> Phase 2 via single-hit cap burst
    simN20.spawnProjectile({
      owner: 'player',
      x: n20Boss.x,
      y: n20Boss.y,
      vx: 0,
      vy: 0,
      radius: 16,
      damage: 315_000,
      pierceLeft: 5,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    simN20.step({ moveX: 0, moveY: 0, dash: false });
    expect(simN20.getSnapshot().boss?.phase).toBe(2);

    // Complete 1.35s Phase 2 transition window
    for (let t = 0; t < 90; t++) {
      pN20.hp = pN20.maxHp;
      pN20.invulnTimer = 0.5;
      simN20.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(simN20.getSnapshot().boss?.phaseTransitionTimer).toBe(0);

    // Phase 2 -> Phase 3 via second burst, clamping Phase 3 Ink Sea target inset
    simN20.spawnProjectile({
      owner: 'player',
      x: n20Boss.x,
      y: n20Boss.y,
      vx: 0,
      vy: 0,
      radius: 16,
      damage: 315_000,
      pierceLeft: 5,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    simN20.step({ moveX: 0, moveY: 0, dash: false });
    const p3SnapImmediate = simN20.getSnapshot().boss;
    expect(p3SnapImmediate?.phase).toBe(3);
    expect(p3SnapImmediate?.inkSeaTargetInset).toBeDefined();
    const p3TargetInset = p3SnapImmediate!.inkSeaTargetInset!;
    expect(p3TargetInset).toBeGreaterThan(0);
    expect(p3TargetInset).toBeLessThanOrEqual(INK_SEA_LORD_INSET_P3);

    // Advance Phase 3 until inkSeaInset reaches its safe clamped cap while verifying player stays clear of all clumps
    for (let t = 0; t < 200; t++) {
      pN20.hp = pN20.maxHp;
      pN20.invulnTimer = 0.5;
      simN20.step({ moveX: 0, moveY: 0, dash: false });
      for (const obs of obstacles) {
        expect(Math.hypot(pN20.x - obs.x, pN20.y - obs.y)).toBeGreaterThanOrEqual(
          obs.radius + pN20.radius - 0.05,
        );
      }
    }
    const p3SnapSettled = simN20.getSnapshot().boss;
    expect(p3SnapSettled?.inkSeaInset).toBeCloseTo(p3TargetInset, 4);

    const safeMinX = arena.wallInset + p3TargetInset;
    const safeMaxX = arena.width - arena.wallInset - p3TargetInset;
    const safeMinY = arena.wallInset + p3TargetInset;
    const safeMaxY = arena.height - arena.wallInset - p3TargetInset;
    for (const obs of obstacles) {
      expect(obs.x - obs.radius - safeMinX).toBeGreaterThanOrEqual(60);
      expect(safeMaxX - (obs.x + obs.radius)).toBeGreaterThanOrEqual(60);
      expect(obs.y - obs.radius - safeMinY).toBeGreaterThanOrEqual(60);
      expect(safeMaxY - (obs.y + obs.radius)).toBeGreaterThanOrEqual(60);
    }
  });

  it('applies exact 1.18x frost_glaze speed boost to grounded units while exempting flyers, Bosses, dashes, dry ground, and non-finite coords', () => {
    const arena = BAMBOO_GROVE_ARENA_CONFIG;
    const frostProbes = [
      { id: 'frost_west', x: 192, y: 640 },
      { id: 'frost_east', x: 1528, y: 640 },
      { id: 'frost_north', x: 860, y: 166 },
      { id: 'frost_south', x: 860, y: 1114 },
    ] as const;

    // All 4 frost_glaze lanes grant exact 1.18x speed boost and resolve via getTerrainZoneAt
    for (const probe of frostProbes) {
      const zone = getTerrainZoneAt(probe.x, probe.y, arena);
      expect(zone?.id).toBe(probe.id);
      expect(zone?.kind).toBe('frost_glaze');
      expect(zone?.speedMult).toBe(FROST_GLAZE_SPEED_MULT);
      expect(getTerrainMoveSpeedMult(probe.x, probe.y, arena)).toBe(FROST_GLAZE_SPEED_MULT);
    }

    // Flying enemies, Bosses, dashing units, dry center ground, and non-finite coordinates stay 1.0x / null
    expect(getTerrainMoveSpeedMult(192, 640, arena, { isFlying: true })).toBe(1);
    expect(getTerrainZoneAt(192, 640, arena, { isFlying: true })).toBeNull();
    expect(getTerrainMoveSpeedMult(192, 640, arena, { isBoss: true })).toBe(1);
    expect(getTerrainZoneAt(192, 640, arena, { isBoss: true })).toBeNull();
    expect(getTerrainMoveSpeedMult(192, 640, arena, { isDashing: true })).toBe(1);
    expect(getTerrainZoneAt(192, 640, arena, { isDashing: true })).toBeNull();

    expect(getTerrainMoveSpeedMult(860, 640, arena)).toBe(1);
    expect(getTerrainZoneAt(860, 640, arena)).toBeNull();

    expect(getTerrainMoveSpeedMult(Number.NaN, 640, arena)).toBe(1);
    expect(getTerrainZoneAt(Number.NaN, 640, arena)).toBeNull();
    expect(getTerrainMoveSpeedMult(192, Number.POSITIVE_INFINITY, arena)).toBe(1);
    expect(getTerrainZoneAt(192, Number.POSITIVE_INFINITY, arena)).toBeNull();
    expect(getTerrainMoveSpeedMult(Number.NEGATIVE_INFINITY, 640, arena)).toBe(1);
    expect(getTerrainZoneAt(Number.NEGATIVE_INFINITY, 640, arena)).toBeNull();

    expect(isFlyingEnemyKind('paper_kite')).toBe(true);
    expect(isFlyingEnemyKind('crow_flock')).toBe(true);
    expect(isFlyingEnemyKind('folding_fan')).toBe(true);
    expect(isFlyingEnemyKind('ink_spirit')).toBe(false);

    // Live CombatSim: player walks 1.18x faster inside frost_west than on dry center ground, while dash ignores terrain mult
    const simMove = new CombatSim({
      seed: 'bg-frost-player-v1',
      arenaMapId: 'bamboo_grove',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
    });
    expect(simMove.arena.id).toBe('bamboo_grove');
    const playerMove = (
      simMove as unknown as { player: { x: number; y: number } }
    ).player;

    playerMove.x = 192;
    playerMove.y = 400; // inside frost_west (x: 136..248, y: 240..1040)
    const frostStartY = playerMove.y;
    for (let t = 0; t < 20; t++) {
      simMove.step({ moveX: 0, moveY: 1, dash: false });
    }
    const frostDist = playerMove.y - frostStartY;

    playerMove.x = 860;
    playerMove.y = 400; // dry center ground
    const dryStartY = playerMove.y;
    for (let t = 0; t < 20; t++) {
      simMove.step({ moveX: 0, moveY: 1, dash: false });
    }
    const dryDist = playerMove.y - dryStartY;
    expect(frostDist).toBeGreaterThan(dryDist);
    expect(frostDist / dryDist).toBeCloseTo(FROST_GLAZE_SPEED_MULT, 4);

    // Dash burst inside frost_west matches dry-ground dash speed 1:1
    playerMove.x = 192;
    playerMove.y = 320;
    const dashFrostStartY = playerMove.y;
    simMove.step({ moveX: 0, moveY: 1, dash: true });
    for (let t = 0; t < 8; t++) {
      simMove.step({ moveX: 0, moveY: 1, dash: false });
    }
    const dashFrostDist = playerMove.y - dashFrostStartY;
    for (let t = 0; t < 10; t++) {
      simMove.step({ moveX: 0, moveY: 0, dash: false });
    }
    playerMove.x = 860;
    playerMove.y = 320;
    const dashDryStartY = playerMove.y;
    simMove.step({ moveX: 0, moveY: 1, dash: true });
    for (let t = 0; t < 8; t++) {
      simMove.step({ moveX: 0, moveY: 1, dash: false });
    }
    const dashDryDist = playerMove.y - dashDryStartY;
    expect(dashFrostDist).toBeCloseTo(dashDryDist, 4);

    // Fresh CombatSim on tick 1 (zero wave spawns): grounded ink_spirit gets 1.18x on frost_west,
    // while flying paper_kite stays 1.0x unaffected
    const simEnemies = new CombatSim({
      seed: 'bg-frost-enemies-v1',
      arenaMapId: 'bamboo_grove',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
    });
    const playerEnemies = (
      simEnemies as unknown as { player: { x: number; y: number } }
    ).player;
    playerEnemies.x = 600;
    playerEnemies.y = 640;

    const walkerFrost = simEnemies.spawnEnemy('ink_spirit', 192, 640, false);
    const walkerDry = simEnemies.spawnEnemy('ink_spirit', 1008, 640, false);
    const flyerFrost = simEnemies.spawnEnemy('paper_kite', 192, 320, { aiTimerOverride: 2.0 });
    const flyerDry = simEnemies.spawnEnemy('paper_kite', 1008, 320, { aiTimerOverride: 2.0 });

    simEnemies.step({ moveX: 0, moveY: 0, dash: false });

    const walkerFrostSpd = Math.hypot(walkerFrost.vx, walkerFrost.vy);
    const walkerDrySpd = Math.hypot(walkerDry.vx, walkerDry.vy);
    const flyerFrostSpd = Math.hypot(flyerFrost.vx, flyerFrost.vy);
    const flyerDrySpd = Math.hypot(flyerDry.vx, flyerDry.vy);

    expect(walkerFrostSpd).toBeGreaterThan(walkerDrySpd);
    expect(walkerFrostSpd / Math.max(1e-6, walkerDrySpd)).toBeCloseTo(
      FROST_GLAZE_SPEED_MULT,
      4,
    );
    expect(flyerFrostSpd).toBeGreaterThan(0);
    expect(flyerFrostSpd).toBeCloseTo(flyerDrySpd, 4);
  });

  it('blocks enemy projectiles across all 6 bamboo clumps with pillar_block shockwaves, lets player fire pass, and slides circles cleanly', () => {
    const arena = BAMBOO_GROVE_ARENA_CONFIG;
    const obstacles = arena.obstacles!;

    // 1) Unit obstacle helpers cover all 6 bamboo clumps deterministically
    for (const obs of obstacles) {
      expect(hitsBlockingObstacle(obs.x + obs.radius + 4, obs.y, 6, arena)?.id).toBe(obs.id);
      expect(
        segmentIntersectsBlockingObstacle(obs.x - 80, obs.y, obs.x + 80, obs.y, 6, arena)?.id,
      ).toBe(obs.id);

      const ent = { x: obs.x + 10, y: obs.y - 6 };
      expect(resolveCircleObstacleCollision(ent, 16, arena)).toBe(true);
      expect(Math.hypot(ent.x - obs.x, ent.y - obs.y)).toBeGreaterThanOrEqual(
        obs.radius + 16 - 1e-4,
      );

      const exactCenter = { x: obs.x, y: obs.y };
      expect(resolveCircleObstacleCollision(exactCenter, 16, arena)).toBe(true);
      expect(Number.isFinite(exactCenter.x) && Number.isFinite(exactCenter.y)).toBe(true);
      expect(Math.hypot(exactCenter.x - obs.x, exactCenter.y - obs.y)).toBeGreaterThanOrEqual(
        obs.radius + 16 - 1e-4,
      );

      const safe = findSafePointClearOfObstacles(obs.x, obs.y, 20, arena);
      expect(Math.hypot(safe.x - obs.x, safe.y - obs.y)).toBeGreaterThanOrEqual(
        obs.radius + 20 + 4 - 1e-4,
      );
    }

    // 2) Live CombatSim: all 6 clumps block enemy projectiles with 'pillar_block' shockwaves and protect player behind cover
    const sim = new CombatSim({
      seed: 'bg-clump-cover-v1',
      night: 1,
      arenaMapId: 'bamboo_grove',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
    });
    const obsW = obstacles[2]!; // bamboo_w (376, 640)
    const p = (
      sim as unknown as {
        player: { x: number; y: number; radius: number; hp: number; maxHp: number };
      }
    ).player;
    p.x = obsW.x + obsW.radius + 45;
    p.y = obsW.y;
    const hpBefore = p.hp;

    for (const obs of obstacles) {
      sim.spawnProjectile({
        owner: 'enemy',
        x: obs.x - obs.radius - 30,
        y: obs.y,
        vx: 420,
        vy: 0,
        radius: 7,
        damage: 25,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 2.0,
        maxLifetime: 2.0,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
    }

    const blockShockwaves = new Map<number, { x: number; y: number }>();
    for (let t = 0; t < 15; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
      for (const sw of sim.getSnapshot().shockwaves) {
        if (sw.kind === 'pillar_block') {
          blockShockwaves.set(sw.id, { x: sw.x, y: sw.y });
        }
      }
    }
    expect(blockShockwaves.size).toBe(6);
    for (const obs of obstacles) {
      const matched = Array.from(blockShockwaves.values()).some(
        (sw) => Math.hypot(sw.x - obs.x, sw.y - obs.y) <= obs.radius + 20,
      );
      expect(matched).toBe(true);
    }
    expect(
      sim.getSnapshot().projectiles.filter((proj) => proj.owner === 'enemy').length,
    ).toBe(0);
    expect(p.hp).toBe(hpBefore);

    // 3) Player projectile passes cleanly unobstructed through bamboo_w and damages enemy behind cover
    p.x = 620;
    p.y = obsW.y;
    const targetEnemy = sim.spawnEnemy('ink_spirit', obsW.x + obsW.radius + 55, obsW.y, false);
    const enemyHpBefore = targetEnemy.hp;
    const prevBlockIds = new Set(blockShockwaves.keys());
    sim.spawnProjectile({
      owner: 'player',
      x: obsW.x - obsW.radius - 30,
      y: obsW.y,
      vx: 560,
      vy: 0,
      radius: 8,
      damage: 40,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      maxLifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    let newBlockDuringPlayerShot = false;
    for (let t = 0; t < 25; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
      for (const sw of sim.getSnapshot().shockwaves) {
        if (sw.kind === 'pillar_block' && !prevBlockIds.has(sw.id)) {
          newBlockDuringPlayerShot = true;
        }
      }
    }
    expect(newBlockDuringPlayerShot).toBe(false);
    expect(targetEnemy.hp).toBeLessThan(enemyHpBefore);

    // 4) Player and grounded enemy slide smoothly around bamboo clumps without penetrating solid radius
    p.x = obsW.x - obsW.radius - p.radius - 8;
    p.y = obsW.y + 8;
    const playerStartY = p.y;
    for (let t = 0; t < 45; t++) {
      p.hp = p.maxHp;
      sim.step({ moveX: 1, moveY: 0, dash: false });
      expect(Math.hypot(p.x - obsW.x, p.y - obsW.y)).toBeGreaterThanOrEqual(
        obsW.radius + p.radius - 0.05,
      );
    }
    expect(p.y).toBeGreaterThan(playerStartY);

    const simSlide = new CombatSim({
      seed: 'bg-enemy-slide-v1',
      night: 1,
      arenaMapId: 'bamboo_grove',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
    });
    const obsE = obstacles[3]!; // bamboo_e (1344, 640)
    const pSlide = (
      simSlide as unknown as { player: { x: number; y: number; hp: number; maxHp: number } }
    ).player;
    pSlide.x = obsE.x + obsE.radius + 90;
    pSlide.y = obsE.y + 12;
    const chaser = simSlide.spawnEnemy('ink_spirit', obsE.x - obsE.radius - 28, obsE.y + 12, false);
    const chaserStartY = chaser.y;
    for (let t = 0; t < 50; t++) {
      pSlide.hp = pSlide.maxHp;
      simSlide.step({ moveX: 0, moveY: 0, dash: false });
      expect(Math.hypot(chaser.x - obsE.x, chaser.y - obsE.y)).toBeGreaterThanOrEqual(
        obsE.radius + chaser.radius - 0.05,
      );
    }
    expect(chaser.y).toBeGreaterThan(chaserStartY);

    // Grounded enemy spawned at exact bamboo clump center is pushed safely clear
    const obsNW = obstacles[0]!;
    const spawnedAtClump = simSlide.spawnEnemy('ink_spirit', obsNW.x, obsNW.y, false);
    expect(Math.hypot(spawnedAtClump.x - obsNW.x, spawnedAtClump.y - obsNW.y)).toBeGreaterThanOrEqual(
      obsNW.radius + spawnedAtClump.radius,
    );
  });

  it('round-trips bamboo_grove through Replay JSON with 100% bit-identical stateHash', () => {
    const seed = 'bg-replay-det-v1';
    const live = new CombatSim({
      seed,
      walkerId: 'frost_wanderer',
      arenaMapId: 'bamboo_grove',
    });
    const recorder = new ReplayRecorder(seed, 'frost_wanderer', {
      arenaMapId: 'bamboo_grove',
    });

    for (let t = 0; t < 240; t++) {
      const input = {
        moveX: t < 150 ? -1 : t < 200 ? 0 : 1,
        moveY: t < 90 ? 0.15 : t < 180 ? 1 : -0.6,
        dash: t === 45 || t === 165,
      };
      recorder.record(live.getTick() + 1, input);
      live.step(input);
    }
    const liveHash = live.getStateHash();
    const json = serializeReplay(recorder.snapshot());
    expect(json).toContain('"arenaMapId":"bamboo_grove"');

    const parsed = parseReplay(json);
    expect(parsed.initialSetup?.arenaMapId).toBe('bamboo_grove');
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
  });

  it('preserves 100% zero-drift parity on courtyard & winding_pavilion terrain queries and shared wave/drop specs', () => {
    // 1) Classic courtyard remains completely flat dry ground across all coordinates
    expect(getTerrainMoveSpeedMult(800, 600, DEFAULT_ARENA_CONFIG)).toBe(1);
    expect(getTerrainZoneAt(800, 600, DEFAULT_ARENA_CONFIG)).toBeNull();
    expect(getTerrainMoveSpeedMult(450, 160, DEFAULT_ARENA_CONFIG)).toBe(1);
    expect(getTerrainZoneAt(450, 160, DEFAULT_ARENA_CONFIG)).toBeNull();
    expect(getTerrainMoveSpeedMult(192, 640, DEFAULT_ARENA_CONFIG)).toBe(1);
    expect(getTerrainZoneAt(192, 640, DEFAULT_ARENA_CONFIG)).toBeNull();

    // 2) Winding Pavilion shallow_ink streams & dry bridges preserve exact 0.78x / 1.0x terrain queries
    const streamProbes = [
      { id: 'stream_nw', x: 450, y: 160 },
      { id: 'stream_ne', x: 1350, y: 160 },
      { id: 'stream_sw', x: 450, y: 920 },
      { id: 'stream_se', x: 1350, y: 920 },
    ] as const;
    for (const probe of streamProbes) {
      const zone = getTerrainZoneAt(probe.x, probe.y, WINDING_PAVILION_ARENA_CONFIG);
      expect(zone?.id).toBe(probe.id);
      expect(zone?.kind).toBe('shallow_ink');
      expect(zone?.speedMult).toBe(SHALLOW_INK_SPEED_MULT);
      expect(getTerrainMoveSpeedMult(probe.x, probe.y, WINDING_PAVILION_ARENA_CONFIG)).toBeCloseTo(
        SHALLOW_INK_SPEED_MULT,
        5,
      );
      expect(
        getTerrainZoneAt(probe.x, probe.y, WINDING_PAVILION_ARENA_CONFIG, { isDashing: true }),
      ).toBeNull();
      expect(
        getTerrainZoneAt(probe.x, probe.y, WINDING_PAVILION_ARENA_CONFIG, { isFlying: true }),
      ).toBeNull();
      expect(
        getTerrainZoneAt(probe.x, probe.y, WINDING_PAVILION_ARENA_CONFIG, { isBoss: true }),
      ).toBeNull();
    }
    expect(getTerrainZoneAt(920, 160, WINDING_PAVILION_ARENA_CONFIG)).toBeNull();
    expect(getTerrainZoneAt(920, 920, WINDING_PAVILION_ARENA_CONFIG)).toBeNull();
    expect(getTerrainZoneAt(920, 540, WINDING_PAVILION_ARENA_CONFIG)).toBeNull();
    expect(getTerrainMoveSpeedMult(920, 540, WINDING_PAVILION_ARENA_CONFIG)).toBe(1);

    // 3) Shared wave & drop specs remain 100% map-independent and unchanged
    const w1 = getNightWaveSpec(1);
    expect(w1.durationSec).toBe(45);
    expect(w1.maxActiveEnemies).toBe(100);
    expect(w1.spawnIntervalStart).toBe(1.1);
    expect(w1.spawnIntervalEnd).toBe(0.5);
    expect(w1.isBossNight).toBe(false);
    expect(w1.bossId).toBeUndefined();

    expect(getNightWaveSpec(7)).toMatchObject({
      isBossNight: true,
      bossId: PAPER_JUDGE_ID,
      maxActiveEnemies: 28,
    });
    expect(getNightWaveSpec(14)).toMatchObject({
      isBossNight: true,
      bossId: THOUSAND_LANTERNS_ID,
      maxActiveEnemies: 34,
    });
    expect(getNightWaveSpec(20)).toMatchObject({
      isBossNight: true,
      bossId: INK_SEA_LORD_ID,
      maxActiveEnemies: 36,
    });

    expect(getEnemyInkDropSoftParams(3)).toEqual({
      softStart: 102,
      halfScale: 38,
      minWeight: 0.03,
    });
    expect(getEnemyInkDropKeepWeight(1, 200)).toBe(1);
    expect(getEnemyInkDropKeepWeight(2, 200)).toBe(1);
    expect(getEnemyInkDropKeepWeight(3, 102)).toBe(1);
    expect(getEnemyInkDropKeepWeight(3, 140)).toBeCloseTo(Math.exp(-1), 6);
    expect(getInkWellspringBonusInkDrops(5)).toBe(12);
    expect(PAPER_JUDGE_KILL_INK_DROPS).toBe(35);
    expect(THOUSAND_LANTERNS_KILL_INK_DROPS).toBe(120);
    expect(INK_SEA_LORD_KILL_INK_DROPS).toBe(200);

    // All 3 maps share identical Night-1 duration and enemy base HP/speed/ink drop tables
    const baselines = ALL_ARENA_MAP_IDS.map((mapId) => {
      const sim = new CombatSim({
        seed: 'shared-spec-parity-v1',
        night: 1,
        arenaMapId: mapId,
        walkerId: 'lantern_bearer',
        startingWeapons: [],
      });
      const snap = sim.getSnapshot();
      const mob = sim.spawnEnemy('ink_spirit', snap.arena.width * 0.5, snap.arena.height * 0.5, false);
      return {
        nightDurationSec: snap.nightDurationSec,
        maxHp: mob.maxHp,
        speed: mob.speed,
        inkMin: mob.inkMin,
        inkMax: mob.inkMax,
      };
    });
    expect(baselines[1]).toEqual(baselines[0]);
    expect(baselines[2]).toEqual(baselines[0]);
  });
});
