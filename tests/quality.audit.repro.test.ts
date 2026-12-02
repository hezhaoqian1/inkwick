import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  INK_SEA_LORD_INSET_P3,
  PLAYER_RADIUS,
  THOUSAND_LANTERNS_ID,
  WINDING_PAVILION_ARENA_CONFIG,
  type CombatSnapshot,
} from '../src/sim/combat';
import { ProceduralBgm, type BgmTimerApi } from '../src/audio';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    BlendModes: { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3 },
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
  },
}));

import { ArenaRenderer } from '../src/render/ArenaRenderer';
import { TEXTURE_KEYS } from '../src/render/InkTextures';
import { ArenaScene } from '../src/scenes/ArenaScene';

function createRenderAuditStubScene() {
  const graphicsList: Array<{ ops: Record<string, number> }> = [];
  const textObjs: Array<{
    text: string;
    x: number;
    y: number;
    depth: number;
    visible: boolean;
  }> = [];
  const imageObjs: Array<{
    key: string;
    x: number;
    y: number;
    depth: number;
    alpha: number;
    scale: number;
    visible: boolean;
  }> = [];
  const setBoundsCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
  const textureSet = new Set<string>();

  const makeGraphics = () => {
    const ops: Record<string, number> = {
      fillRect: 0,
      strokeRect: 0,
      lineBetween: 0,
      fillTriangle: 0,
      strokePath: 0,
      fillPath: 0,
      fillCircle: 0,
      strokeCircle: 0,
    };
    const g = {
      ops,
      visible: true,
      depth: 0,
      clear() {
        for (const k of Object.keys(ops)) ops[k] = 0;
        return g;
      },
      setDepth(d: number) {
        g.depth = d;
        return g;
      },
      setScrollFactor() {
        return g;
      },
      setVisible(v: boolean) {
        g.visible = v;
        return g;
      },
      setAlpha() {
        return g;
      },
      setPosition() {
        return g;
      },
      fillStyle() {
        return g;
      },
      lineStyle() {
        return g;
      },
      fillRect() {
        ops.fillRect += 1;
        return g;
      },
      strokeRect() {
        ops.strokeRect += 1;
        return g;
      },
      fillRoundedRect() {
        ops.fillRect += 1;
        return g;
      },
      strokeRoundedRect() {
        ops.strokeRect += 1;
        return g;
      },
      fillCircle() {
        ops.fillCircle += 1;
        return g;
      },
      strokeCircle() {
        ops.strokeCircle += 1;
        return g;
      },
      fillEllipse() {
        return g;
      },
      strokeEllipse() {
        return g;
      },
      fillTriangle() {
        ops.fillTriangle += 1;
        return g;
      },
      strokeTriangle() {
        return g;
      },
      lineBetween() {
        ops.lineBetween += 1;
        return g;
      },
      beginPath() {
        return g;
      },
      moveTo() {
        return g;
      },
      lineTo() {
        return g;
      },
      arc() {
        return g;
      },
      closePath() {
        return g;
      },
      strokePath() {
        ops.strokePath += 1;
        return g;
      },
      fillPath() {
        ops.fillPath += 1;
        return g;
      },
      generateTexture(key: string) {
        textureSet.add(key);
      },
      destroy() {},
    };
    graphicsList.push(g);
    return g;
  };

  const makeObj = (extra?: { text?: string; key?: string }) => {
    const obj = {
      text: extra?.text ?? '',
      key: extra?.key ?? '',
      x: 0,
      y: 0,
      depth: 0,
      width: 100,
      height: 100,
      alpha: 1,
      scale: 1,
      visible: true,
      setDepth(d: number) {
        obj.depth = d;
        return obj;
      },
      setOrigin() {
        return obj;
      },
      setScrollFactor() {
        return obj;
      },
      setVisible(v: boolean) {
        obj.visible = v;
        return obj;
      },
      setAlpha(a: number) {
        obj.alpha = a;
        return obj;
      },
      setPosition(x: number, y: number) {
        obj.x = x;
        obj.y = y;
        return obj;
      },
      setSize(w: number, h: number) {
        obj.width = w;
        obj.height = h;
        return obj;
      },
      setDisplaySize(w: number, h: number) {
        obj.width = w;
        obj.height = h;
        return obj;
      },
      setScale(s: number) {
        obj.scale = s;
        return obj;
      },
      setRotation() {
        return obj;
      },
      setTint() {
        return obj;
      },
      setTintFill() {
        return obj;
      },
      clearTint() {
        return obj;
      },
      setStrokeStyle() {
        return obj;
      },
      setFillStyle() {
        return obj;
      },
      setPadding() {
        return obj;
      },
      setShadow() {
        return obj;
      },
      setWordWrapWidth() {
        return obj;
      },
      setFlipX() {
        return obj;
      },
      setFlipY() {
        return obj;
      },
      setAngle() {
        return obj;
      },
      setActive() {
        return obj;
      },
      setInteractive() {
        return obj;
      },
      on() {
        return obj;
      },
      off() {
        return obj;
      },
      getBounds() {
        return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
      },
      setBlendMode() {
        return obj;
      },
      setTexture() {
        return obj;
      },
      setText(t: string) {
        obj.text = t;
        return obj;
      },
      setColor() {
        return obj;
      },
      setBackgroundColor() {
        return obj;
      },
      setStyle() {
        return obj;
      },
      add() {
        return obj;
      },
      destroy() {},
    };
    return obj;
  };

  const mainCam = {
    width: 1280,
    height: 720,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    setBackgroundColor() {},
    setBounds(x: number, y: number, w: number, h: number) {
      setBoundsCalls.push({ x, y, w, h });
    },
    setViewport() {},
    setZoom() {},
  };

  const scene = {
    scale: { width: 1280, height: 720 },
    cameras: { main: mainCam },
    textures: {
      exists: (key: string) => textureSet.has(key),
      createCanvas: () => null,
      get: () => ({ key: 'stub' }),
      addCanvas: (key: string) => {
        textureSet.add(key);
      },
    },
    add: {
      graphics: () => makeGraphics(),
      rectangle: () => makeObj(),
      tileSprite: () => makeObj(),
      image: (_x: number, _y: number, key: string) => {
        const img = makeObj({ key });
        imageObjs.push(img);
        return img;
      },
      text: (_x: number, _y: number, text: string) => {
        const t = makeObj({ text });
        textObjs.push(t);
        return t;
      },
      container: () => makeObj(),
    },
  };

  return { scene, mainCam, graphicsList, textObjs, imageObjs, setBoundsCalls };
}

describe('Retrospective Quality Audit Repro Tests (ff6978c..284cc34)', () => {
  it('REPRO-1 [Combat Feel · P0]: Winding Pavilion N20 Ink Sea P3 must preserve a walkable outer corridor past stone pillars (and never trap player in Ink Sea erosion), while Courtyard keeps full 270px inset', () => {
    // 1) Winding Pavilion: stone pillars at y=360 and y=720 with r=38 -> outer edges at 322 & 758.
    const wpSim = new CombatSim({
      seed: 'audit-n20-wp-p3',
      night: 20,
      arenaMapId: 'winding_pavilion',
    });
    // Spawn Night 20 Ink Sea Lord (at tick 30) and push to Phase 3
    for (let i = 0; i < 35; i++) {
      wpSim.step({ moveX: 0, moveY: 0, dash: false });
    }
    const wpBoss = wpSim.getSnapshot().enemies.find((e) => e.isBoss);
    expect(wpBoss).toBeDefined();
    // Drive Boss through P1 -> P2 -> P3 phase locks
    const wpInternal = wpSim as unknown as {
      applyDamageToEnemy: (
        e: unknown,
        dmg: number,
        opts: { crit: boolean; directional: boolean },
      ) => void;
      bossRuntime: { phaseTransitionTimer: number };
      inkSeaInset: number;
      inkSeaTargetInset: number;
    };
    const hitOpts = { crit: false, directional: false };
    wpInternal.applyDamageToEnemy(wpBoss, 310_000, hitOpts);
    wpInternal.bossRuntime.phaseTransitionTimer = 0;
    wpInternal.applyDamageToEnemy(wpBoss, 310_000, hitOpts);
    wpInternal.bossRuntime.phaseTransitionTimer = 0;
    // Let inkSeaInset converge to its P3 target
    for (let i = 0; i < 300; i++) {
      wpSim.step({ moveX: 0, moveY: 0, dash: false });
    }

    const wpSnap = wpSim.getSnapshot();
    const wpInset = wpSnap.boss?.inkSeaInset ?? 0;
    const safeMinY = wpSnap.arena.wallInset + wpInset;
    const nwPillar = WINDING_PAVILION_ARENA_CONFIG.obstacles![0]!;
    const pillarOuterNorthEdge = nwPillar.y - nwPillar.radius; // 322
    const outerCorridorPx = pillarOuterNorthEdge - safeMinY;

    // Must allow a player (diameter = 32px) + comfortable dodging room (>= 56px total) to circle outside pillars!
    expect(outerCorridorPx).toBeGreaterThanOrEqual(PLAYER_RADIUS * 2 + 24);

    // 2) Courtyard zero-drift check: Courtyard has no obstacles so P3 still reaches full 270px inset
    const cySim = new CombatSim({
      seed: 'audit-n20-cy-p3',
      night: 20,
      arenaMapId: 'courtyard',
    });
    for (let i = 0; i < 35; i++) {
      cySim.step({ moveX: 0, moveY: 0, dash: false });
    }
    const cyBoss = cySim.getSnapshot().enemies.find((e) => e.isBoss);
    const cyInternal = cySim as unknown as {
      applyDamageToEnemy: (
        e: unknown,
        dmg: number,
        opts: { crit: boolean; directional: boolean },
      ) => void;
      bossRuntime: { phaseTransitionTimer: number };
    };
    cyInternal.applyDamageToEnemy(cyBoss, 310_000, hitOpts);
    cyInternal.bossRuntime.phaseTransitionTimer = 0;
    cyInternal.applyDamageToEnemy(cyBoss, 310_000, hitOpts);
    cyInternal.bossRuntime.phaseTransitionTimer = 0;
    for (let i = 0; i < 300; i++) {
      cySim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(cySim.getSnapshot().boss?.inkSeaInset).toBe(INK_SEA_LORD_INSET_P3);
  });

  it('REPRO-2 [Combat Feel · P1]: crow_flock diving head-first into a Winding Pavilion stone pillar must terminate charge into cooldown instead of grinding against the pillar', () => {
    const sim = new CombatSim({
      seed: 'audit-crow-pillar',
      arenaMapId: 'winding_pavilion',
    });
    // Place player on the far side of pillar_nw (570, 360) and spawn crow directly west charging east into the pillar
    const snap0 = sim.getSnapshot();
    const player = snap0.player as { x: number; y: number };
    player.x = 760;
    player.y = 360;

    const crow = sim.spawnEnemy('crow_flock', 495, 360);
    crow.aiState = 'charge';
    crow.aiTimer = 0.65; // long remaining dive
    crow.chargeDirX = 1;
    crow.chargeDirY = 0;

    for (let i = 0; i < 15; i++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    // After impacting pillar_nw (570, 360, r=38), crow must end charge cleanly into cooldown
    expect(crow.aiState).toBe('cooldown');
  });

  it('REPRO-3 [UI Sightlines · P1]: formationCountLabel must render on the ground layer below player/enemies/projectiles and shift clear when player stands on array centroid', () => {
    const { scene, textObjs } = createRenderAuditStubScene();
    const renderer = new ArenaRenderer(scene as never, WINDING_PAVILION_ARENA_CONFIG);

    const sim = new CombatSim({
      seed: 'audit-formation-label',
      walkerId: 'formation_master',
      arenaMapId: 'winding_pavilion',
    });
    const baseSnap = sim.getSnapshot();
    // Place player dead-center on the triangle centroid (920, 540) with 2 enemies inside
    const mockSnap: CombatSnapshot = {
      ...baseSnap,
      player: { ...baseSnap.player, x: 920, y: 540 },
      formationNodes: [
        { id: 1, x: 760, y: 460, ttl: 10, maxTtl: 13 },
        { id: 2, x: 1080, y: 460, ttl: 10, maxTtl: 13 },
        { id: 3, x: 920, y: 700, ttl: 10, maxTtl: 13 },
      ],
      formationEnemyCount: 2,
    };

    renderer.render(mockSnap, 1 / 60);

    const formLabel = textObjs.find((t) => t.text.includes('三才阵'));
    expect(formLabel).toBeDefined();
    expect(formLabel!.visible).toBe(true);
    // Must stay on ground array layer (< enemies depth 10 & player depth 12), never depth 14.5 on top of player/projectiles!
    expect(formLabel!.depth).toBeLessThan(10);
    // Must shift away from the player's body so it doesn't sit directly on top of the player/damage floaters
    const distFromPlayer = Math.hypot(
      formLabel!.x - mockSnap.player.x,
      formLabel!.y - mockSnap.player.y,
    );
    expect(distFromPlayer).toBeGreaterThanOrEqual(42);
  });

  it('REPRO-4 [UI Sightlines · P1]: 720p camera bottom scroll margin on Winding Pavilion must keep south-edge player strictly above the 212px expanded Hand Dock', () => {
    const { scene, mainCam } = createRenderAuditStubScene();
    const renderer = new ArenaRenderer(scene as never, WINDING_PAVILION_ARENA_CONFIG);

    const sim = new CombatSim({
      seed: 'audit-south-camera',
      arenaMapId: 'winding_pavilion',
    });
    const baseSnap = sim.getSnapshot();
    const southPlayerY =
      WINDING_PAVILION_ARENA_CONFIG.height -
      WINDING_PAVILION_ARENA_CONFIG.wallInset -
      PLAYER_RADIUS; // 1016
    const southSnap: CombatSnapshot = {
      ...baseSnap,
      player: { ...baseSnap.player, x: 920, y: southPlayerY },
    };

    // Let camera smoothly catch up to south edge
    for (let i = 0; i < 90; i++) {
      renderer.render(southSnap, 1 / 60);
    }

    const playerScreenY = southPlayerY - mainCam.scrollY;
    const expandedHandDockTopY = 720 - 212; // 508px when preview ribbon is open
    // Player body (r=16) must stay cleanly above the 212px expanded Hand Dock!
    expect(playerScreenY + PLAYER_RADIUS).toBeLessThanOrEqual(expandedHandDockTopY - 8);
  });

  it('REPRO-5 [FPS / GC · P1]: CombatSim.getSnapshot() must reuse cached formationNodes array across ticks instead of allocating a fresh array every 60fps frame', () => {
    const sim = new CombatSim({
      seed: 'audit-formation-snapshot-gc',
      walkerId: 'formation_master',
      arenaMapId: 'winding_pavilion',
    });
    // Dash to place a formation stake
    sim.step({ moveX: 1, moveY: 0, dash: true });
    const snap1 = sim.getSnapshot();
    const firstTtl = snap1.formationNodes![0]!.ttl;
    // Step additional ticks and confirm same array reference with updated TTL in place
    sim.step({ moveX: 0, moveY: 0, dash: false });
    const snap2 = sim.getSnapshot();

    expect(snap1.formationNodes?.length).toBeGreaterThan(0);
    expect(snap1.formationNodes).toBe(snap2.formationNodes);
    expect(snap2.formationNodes![0]!.ttl).toBeLessThan(firstTtl);
  });

  it('REPRO-6 [FPS / earcut · P1]: Night 14 Thousand Lantern Pavilion Boss rendering must issue zero fillPath() (earcut) calls per frame', () => {
    const { scene, graphicsList } = createRenderAuditStubScene();
    const renderer = new ArenaRenderer(scene as never, DEFAULT_ARENA_CONFIG);

    const sim = new CombatSim({
      seed: 'audit-n14-earcut',
      night: 14,
      arenaMapId: 'courtyard',
    });
    for (let i = 0; i < 35; i++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    const snap = sim.getSnapshot();
    expect(snap.boss?.bossId).toBe(THOUSAND_LANTERNS_ID);

    // Clear initial constructor counts then render 1 combat frame
    for (const g of graphicsList) {
      g.ops.fillPath = 0;
    }
    renderer.render(snap, 1 / 60);

    const totalFillPath = graphicsList.reduce((sum, g) => sum + g.ops.fillPath, 0);
    expect(totalFillPath).toBe(0);
  });

  it('REPRO-7 [FPS / DOM Thrash · P1]: fluctuating formationEnemyCount with 0 selected cards during an 80-enemy swarm must NOT bypass the 75ms CombatOverlay swarm throttle', () => {
    // Exercise ArenaScene.syncCombatOverlay directly with a minimal stubbed instance
    let overlayUpdateCalls = 0;
    const captured: { hand: Record<string, unknown> | null } = { hand: null };
    const sim = new CombatSim({
      seed: 'audit-swarm-overlay-throttle',
      walkerId: 'formation_master',
      arenaMapId: 'winding_pavilion',
    });
    const baseSnap = sim.getSnapshot();
    const fakeEnemies = Array.from({ length: 80 }, (_, idx) => ({
      ...baseSnap.player,
      id: idx + 10,
      kind: 'ink_spirit' as const,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      hp: 10,
      maxHp: 10,
      speed: 80,
      contactDamage: 5,
      elite: false,
      affixes: [],
      hitFlashTimer: 0,
      slowTimer: 0,
      slowFactor: 1,
      frozenTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      burnTickAccum: 0,
      contagiousBurn: false,
      wobblePhase: 0,
      inkMin: 1,
      inkMax: 1,
      attackCooldown: 0,
      facingAngle: 0,
      aiState: 'chase' as const,
      aiTimer: 0,
      telegraphRadius: 0,
      chargeDirX: 1,
      chargeDirY: 0,
      hasteTimer: 0,
      isSplitChild: false,
      reflectHitCount: 0,
      reflectCooldown: 0,
    }));

    const sceneInstance = Object.create(ArenaScene.prototype) as Record<string, unknown>;
    sceneInstance.combatOverlay = {
      update: (payload: { hand?: Record<string, unknown> }) => {
        overlayUpdateCalls += 1;
        captured.hand = payload.hand ?? null;
      },
      hand: {
        setThreatOccluded: () => {},
      },
    };
    sceneInstance.sim = sim;
    sceneInstance.replayPlayer = null;
    sceneInstance.walkerSelectUI = null;
    sceneInstance.shopUI = null;
    sceneInstance.runResultUI = null;
    sceneInstance.settingsModalUI = null;
    sceneInstance.codexModalUI = null;
    sceneInstance.buildDrawerUI = null;
    sceneInstance.onboardingHandHidden = false;
    sceneInstance.onboardingWickBarHidden = false;
    sceneInstance.overlaySelectedCount = 0; // 0 cards selected!
    sceneInstance.overlaySyncElapsedSec = 0;
    sceneInstance.viewportRectsDirty = false;
    sceneInstance.dockRectDirty = false;
    sceneInstance.wickRectDirty = false;
    sceneInstance.dockRevealSettleTimer = 0;
    sceneInstance.cachedCanvasRect = null;
    sceneInstance.cachedDockRect = null;
    sceneInstance.cachedWickRect = null;
    sceneInstance.wickLayoutFingerprint = {
      night: -1,
      count: -1,
      ids: [],
      sects: [],
      secondarySects: [],
    };
    sceneInstance.lastDockHandSize = -1;
    sceneInstance.lastDockBurnedCount = -1;
    sceneInstance.lastDockSelectedCount = -1;
    sceneInstance.lastDockOnboardingHidden = false;
    sceneInstance.handThreatOccluded = false;
    sceneInstance.cameras = { main: { width: 1280, height: 720, scrollX: 0, scrollY: 0, zoom: 1 } };
    sceneInstance.isBuildDrawerOpen = () => false;
    sceneInstance.arenaRenderer = { setBossHudTopY: () => {} };
    sceneInstance.lastAppliedOnboardingTopPx = null;
    sceneInstance.syncWickClearance = () => {};
    sceneInstance.syncHandDockOcclusion = () => {};

    const syncOverlay = (
      sceneInstance as unknown as {
        syncCombatOverlay: (snap: CombatSnapshot, dt?: number) => void;
      }
    ).syncCombatOverlay.bind(sceneInstance);

    const nodes = [
      { id: 1, x: 760, y: 460, ttl: 10, maxTtl: 13 },
      { id: 2, x: 1080, y: 460, ttl: 10, maxTtl: 13 },
      { id: 3, x: 920, y: 700, ttl: 10, maxTtl: 13 },
    ];

    // Initial forced sync + 1 layout settle frame establish steady-state baseline
    syncOverlay({
      ...baseSnap,
      enemies: fakeEnemies,
      formationNodes: nodes,
      formationEnemyCount: 1,
    });
    syncOverlay(
      {
        ...baseSnap,
        enemies: fakeEnemies,
        formationNodes: nodes,
        formationEnemyCount: 1,
      },
      1 / 60,
    );
    // Explicitly keep wickRectDirty=true on 0-wick Night 1 to verify it never bypasses swarm throttle
    sceneInstance.wickRectDirty = true;
    overlayUpdateCalls = 0;

    // Simulate 12 consecutive 60fps frames (~200ms) where enemies constantly cross the triangle edge
    for (let f = 0; f < 12; f++) {
      syncOverlay(
        {
          ...baseSnap,
          enemies: fakeEnemies,
          formationNodes: nodes,
          formationEnemyCount: (f % 4) + 1,
        },
        1 / 60,
      );
    }

    // With 75ms swarm throttle (and fixed wickRectDirty / formationEnemyCount gate), 12 frames (200ms) <= 3 updates!
    expect(overlayUpdateCalls).toBeLessThanOrEqual(3);
    expect(captured.hand?.enemiesInsideFormation).toBeUndefined();

    // Holding wick_trigram_core (三才阵芯) at 0 selected cards MUST still forward live enemiesInsideFormation
    syncOverlay({
      ...baseSnap,
      enemies: fakeEnemies,
      wicks: [{ id: 'wick_trigram_core', sect: 'misc', stacks: 0 }],
      formationNodes: nodes,
      formationEnemyCount: 7,
    });
    expect(captured.hand?.enemiesInsideFormation).toBe(7);

    // When player DOES select cards, live formationEnemyCount change must still flush immediately (0ms latency)
    sceneInstance.overlaySelectedCount = 2;
    const beforeSelected = overlayUpdateCalls;
    syncOverlay(
      {
        ...baseSnap,
        enemies: fakeEnemies,
        formationNodes: nodes,
        formationEnemyCount: 9,
      },
      1 / 60,
    );
    expect(overlayUpdateCalls).toBe(beforeSelected + 1);
    expect(captured.hand?.enemiesInsideFormation).toBe(9);
  });

  it('REPRO-8 [Audio Feel · P1]: ProceduralBgm mood switch within lookahead must not schedule overlapping notes earlier than previously scheduled steps', () => {
    let now = 1.0;
    const scheduledStartTimes: number[] = [];
    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });
    const ctx = {
      get currentTime() {
        return now;
      },
      state: 'running',
      destination: {},
      createGain: () => ({ gain: makeParam(), connect() {}, disconnect() {} }),
      createBiquadFilter: () => ({
        type: 'lowpass',
        frequency: makeParam(),
        Q: makeParam(),
        connect() {},
      }),
      createOscillator: () => ({
        type: 'sine',
        frequency: makeParam(),
        connect() {},
        start(t: number) {
          scheduledStartTimes.push(t);
        },
        stop() {},
      }),
      createBufferSource: () => ({
        buffer: null,
        connect() {},
        start(t: number) {
          scheduledStartTimes.push(t);
        },
        stop() {},
      }),
    } as unknown as AudioContext;

    const timerApi: BgmTimerApi = {
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearInterval: () => {},
    };
    const bgm = new ProceduralBgm(timerApi);
    bgm.attachContext(ctx, { getChannelData: () => new Float32Array(32) } as unknown as AudioBuffer);
    // boss_p2 (132 BPM, stepDur=0.227s): at t=1.0 -> step 0 at 1.03; advance to t=1.04 -> step 1 scheduled at 1.257s
    bgm.syncContext({
      phase: 'combat',
      night: 20,
      bossId: 'ink_sea_lord',
      bossPhase: 2,
      bossAlive: true,
    });
    now = 1.04;
    bgm.tick(now);
    const maxPrevTime = Math.max(...scheduledStartTimes);
    const prevCount = scheduledStartTimes.length;
    expect(prevCount).toBeGreaterThan(0);
    expect(maxPrevTime).toBeGreaterThan(1.2);

    // 10ms later (still BEFORE already-scheduled step at 1.257s!), transition to boss_p3
    now = 1.05;
    bgm.syncContext({
      phase: 'combat',
      night: 20,
      bossId: 'ink_sea_lord',
      bossPhase: 3,
      bossAlive: true,
    });
    bgm.tick(now);

    const newStarts = scheduledStartTimes.slice(prevCount);
    if (newStarts.length > 0) {
      const minNewTime = Math.min(...newStarts);
      // Must never regress backward before the already-scheduled audio note time!
      expect(minNewTime).toBeGreaterThanOrEqual(maxPrevTime);
    }
    bgm.destroy();

    // Also verify slow mood (shop 76 BPM, stepDur=0.395s -> step 2 Fs4 at 5.8195s pushes nextStepTime to 6.2142s > now + 0.6s!)
    scheduledStartTimes.length = 0;
    now = 5.0;
    const slowBgm = new ProceduralBgm(timerApi);
    slowBgm.attachContext(ctx, { getChannelData: () => new Float32Array(32) } as unknown as AudioBuffer);
    slowBgm.syncContext({ phase: 'shop', night: 1, shopOpen: true }); // step 0 at t=5.03 -> nextStepTime=5.4247
    now = 5.2;
    slowBgm.tick(now); // step 1 (rest) at t=5.4247 -> nextStepTime=5.8195
    now = 5.6;
    slowBgm.tick(now); // step 2 (Fs4) at t=5.8195 -> nextStepTime=6.2142 (now + 0.6142s > 0.6s!)
    const maxShopTime = Math.max(...scheduledStartTimes);
    const shopCount = scheduledStartTimes.length;
    expect(maxShopTime).toBeGreaterThan(5.8);

    now = 5.61;
    slowBgm.syncContext({ phase: 'combat', night: 2 });
    slowBgm.tick(now);
    const combatStarts = scheduledStartTimes.slice(shopCount);
    if (combatStarts.length > 0) {
      expect(Math.min(...combatStarts)).toBeGreaterThanOrEqual(maxShopTime);
    }
    slowBgm.destroy();
  });

  it('REPRO-9 [Render Quality · P2]: ArenaRenderer.setArena() preserves low-quality lantern glow alpha (0.34) after switching courtyard -> winding_pavilion', () => {
    const { scene, imageObjs } = createRenderAuditStubScene();
    const renderer = new ArenaRenderer(scene as never, DEFAULT_ARENA_CONFIG);
    renderer.setGraphicsQuality('low');

    const beforeCount = imageObjs.length;
    renderer.setArena(WINDING_PAVILION_ARENA_CONFIG);
    const newLanternGlows = imageObjs
      .slice(beforeCount)
      .filter((img) => img.key === TEXTURE_KEYS.LANTERN_GLOW);
    expect(newLanternGlows.length).toBe(12); // 8 perimeter + 4 stone pillar crowns
    for (const glow of newLanternGlows) {
      expect(glow.alpha).toBeCloseTo(0.34, 5);
    }
  });

  it('REPRO-10 [Determinism Guard]: Multi-night formation_master on winding_pavilion produces bit-identical getStateHash() across fresh run vs sim.reset(seed)', () => {
    const runSequence = (sim: CombatSim): number => {
      // Night 1 (short 1s override) -> shop -> startNextNight() -> Night 2 with dashes & array casts
      for (let t = 0; t < 70; t++) {
        const angle = (t / 20) * Math.PI;
        sim.step({
          moveX: Math.cos(angle),
          moveY: Math.sin(angle),
          dash: t === 15 || t === 58,
        });
      }
      expect(sim.getSnapshot().phase).toBe('shop');
      sim.startNextNight();
      expect(sim.getSnapshot().night).toBe(2);
      for (let t = 0; t < 180; t++) {
        const angle = (t / 35) * Math.PI;
        const hand = sim.getSnapshot().cards.hand;
        const castIndices = t === 90 && hand.length >= 2 ? [0, 1] : undefined;
        sim.step({
          moveX: Math.cos(angle),
          moveY: Math.sin(angle),
          dash: t === 25 || t === 110,
          ...(castIndices ? { castIndices } : {}),
        });
      }
      return sim.getStateHash();
    };

    const opts = {
      seed: 'audit-replay-fm-wp',
      walkerId: 'formation_master' as const,
      arenaMapId: 'winding_pavilion' as const,
      nightDurationSec: 1.0,
    };
    const simA = new CombatSim(opts);
    const hashLive = runSequence(simA);

    // Mutate dirty state (including dashing on final tick) before reset()
    simA.step({ moveX: 1, moveY: 0, dash: true });
    simA.reset('audit-replay-fm-wp');
    const hashReset = runSequence(simA);

    const simFresh = new CombatSim(opts);
    const hashFresh = runSequence(simFresh);

    expect(hashReset).toBe(hashLive);
    expect(hashFresh).toBe(hashLive);
  });
});
