import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT, type InputFrame } from '../src/sim/contracts';
import {
  CombatSim,
  INK_SEA_LORD_ID,
  THOUSAND_LANTERNS_ID,
} from '../src/sim/combat';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  serializeReplay,
} from '../src/sim/core';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    BlendModes: { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3 },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
  },
}));

vi.mock('../src/render/InkTextureFactory', () => ({
  INK_TEXTURES: {
    PLAYER: 'player',
    PLAYER_LANTERN_BEARER: 'p_lb',
    PLAYER_BOOK_BURNER: 'p_bb',
    PLAYER_FROST_WANDERER: 'p_fw',
    PLAYER_THUNDER_DISCIPLE: 'p_td',
    PLAYER_FACELESS_ACTOR: 'p_fa',
    PLAYER_GAMBLER: 'p_gb',
    INK_DROP: 'ink_drop',
    DROP_INK: 'ink_drop',
    DROP_GLOW: 'drop_glow',
    RING_GLOW: 'ring_glow',
    PARTICLE_SOFT: 'p_soft',
    PARTICLE_INK: 'p_ink',
    PAPER_GRAIN: 'paper_grain',
    BOSS_PAPER_JUDGE: 'boss_judge',
    BOSS_THOUSAND_LANTERNS: 'boss_pavilion',
    BOSS_INK_SEA_LORD: 'boss_ink_sea',
    PROJ_ENEMY_DANGER: 'proj_enemy',
    PROJ_REFLECTED: 'proj_reflected',
    PROJ_TALISMAN_DART: 'proj_dart',
    PROJ_LANTERN_FLAME: 'proj_flame',
    PROJ_INK_BOLT: 'proj_bolt',
    PROJ_ABACUS_BEAD: 'proj_bead',
  },
  ENEMY_VISUAL_SPECS: {
    ink_spirit: { key: 'ink_spirit', refRadius: 17, originX: 0.5, originY: 0.5, rotateMode: 'move' },
    paper_kite: { key: 'paper_kite', refRadius: 17, originX: 0.5, originY: 0.5, rotateMode: 'facing' },
    lantern_ghost: { key: 'lantern_ghost', refRadius: 16, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
    shadow_umbrella: { key: 'shadow_umbrella', refRadius: 20, originX: 0.5, originY: 0.5, rotateMode: 'facing' },
    crow_flock: { key: 'crow_flock', refRadius: 13, originX: 0.5, originY: 0.5, rotateMode: 'move' },
    inkstone_golem: { key: 'inkstone_golem', refRadius: 30, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
    talisman_doll: { key: 'talisman_doll', refRadius: 16, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
    night_watchman: { key: 'night_watchman', refRadius: 19, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
  },
  generateInkTextures: () => {},
}));

import { ArenaRenderer } from '../src/render/ArenaRenderer';
import {
  hasHandDockThreat,
  resolveInitialAutoDrawPause,
  shouldResetOnboardingOnReplayCancel,
  shouldSuppressOnboardingSlipForShopGuide,
} from '../src/scenes/ArenaScene';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function hitBoss(sim: CombatSim, boss: { x: number; y: number }, damage: number): void {
  sim.spawnProjectile({
    owner: 'player',
    weaponId: 'talisman_dart',
    x: boss.x,
    y: boss.y,
    vx: 0,
    vy: 0,
    radius: 24,
    damage,
    pierceLeft: 0,
    bouncesLeft: 0,
    lifetime: 0.5,
    maxLifetime: 0.5,
    knockback: 0,
    critChance: 0,
    critMult: 1,
  });
  sim.step(IDLE);
}

function makeStubPhaserScene(width = 1280, height = 720) {
  const makeDisplayObj = (): Record<string, any> => {
    const obj: Record<string, any> = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: true,
      depth: 0,
      alpha: 1,
      text: '',
      setDepth(d: number) { obj.depth = d; return proxy; },
      setVisible(v: boolean) { obj.visible = v; return proxy; },
      setAlpha(a: number) { obj.alpha = a; return proxy; },
      setPosition(x: number, y: number) { obj.x = x; obj.y = y; return proxy; },
      setText(t: string) { obj.text = t; return proxy; },
      destroy() {},
    };
    const proxy: Record<string, any> = new Proxy(obj, {
      get(target, prop) {
        if (prop in target) return target[prop as string];
        if (typeof prop === 'string') return () => proxy;
        return undefined;
      },
    });
    return proxy;
  };
  return {
    add: {
      graphics: () => makeDisplayObj(),
      rectangle: () => makeDisplayObj(),
      circle: () => makeDisplayObj(),
      ellipse: () => makeDisplayObj(),
      image: () => makeDisplayObj(),
      sprite: () => makeDisplayObj(),
      tileSprite: () => makeDisplayObj(),
      text: (_x: number, _y: number, txt: string) => {
        const o = makeDisplayObj();
        o.text = txt;
        return o;
      },
      container: () => {
        const o = makeDisplayObj();
        o.add = () => o;
        return o;
      },
    },
    cameras: {
      main: {
        width,
        height,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        setBounds() {},
        startFollow() {},
        setBackgroundColor() {},
        shake() {},
        centerOn(x: number, y: number) {
          this.scrollX = x - width * 0.5;
          this.scrollY = y - height * 0.5;
        },
      },
    },
    textures: { exists: () => true },
    scale: { width, height },
  };
}

describe('4-Axis Quality Look-Back Audit Reproduction Tests (HEAD 47e3318)', () => {
  // --- Axis 1: Combat Feel ---
  it('[1.1 MAJOR] autoDrawPaused freezes timed draws WITHOUT freezing castCooldownRemaining or dashExpiryTimers', () => {
    const sim = new CombatSim({
      seed: 'audit-1-1-pause-cd',
      night: 1,
      pauseAutoDrawInitially: true,
    });
    const openingIds = sim.getCardState().hand.map((c) => c.id);
    sim.step({ moveX: 1, moveY: 0, dash: true });
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sim.getCardState().castsThisNight).toBe(1);
    expect(sim.getCardState().castCooldownRemaining).toBeGreaterThan(0);

    // Step 5 full seconds (300 ticks) while autoDrawPaused remains true:
    // cooldown & dash timers MUST expire cleanly, while timed draws stay frozen at 0!
    for (let i = 0; i < 300; i++) {
      sim.step(IDLE);
    }
    expect(sim.getCardState().castCooldownRemaining).toBe(0);
    expect(sim.getCardState().hand.length).toBe(openingIds.length - 2);
    expect(sim.getBurnedThisNight()).toBe(0);

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0] });
    expect(sim.getCardState().castsThisNight).toBe(2);
  });

  it('[1.2 MAJOR] Ink Sea Lord Phase 2->3 corner & off-center edge tide-rescue pulls player cleanly inside sanctuary at Lamp 1 & Lamp 10', () => {
    const startPositions: readonly [string, (wallInset: number, pRadius: number) => [number, number]][] = [
      ['corner', (w, r) => [w + 185 + r + 1, w + 185 + r + 1]],
      ['off-center top edge', (w, r) => [w + 185 + r + 102, w + 185 + r + 1]],
    ];
    for (const [posLabel, posFn] of startPositions) {
      for (const [label, runModifiers] of [
        ['Lamp 1', undefined],
        [
          'Lamp 10',
          { bossHpMult: 1.25, bossAttackRateMult: 1.15, bossPhase3SpeedMult: 1.25 },
        ],
      ] as const) {
        const sim = new CombatSim({
          seed: `audit-1-2-${posLabel}-${label}`,
          night: 20,
          startingWeapons: [],
          startingStats: { maxHp: 9999 },
          ...(runModifiers ? { runModifiers } : {}),
        });
        const boss = sim.spawnBoss(INK_SEA_LORD_ID);

        // Advance to Phase 2 and settle inkSeaInset to 185
        boss.hp = Math.floor((boss.maxHp * 2) / 3) + 1;
        hitBoss(sim, boss, 500);
        for (let t = 0; t < 360; t++) {
          sim.step(IDLE);
          const b = sim.getSnapshot().boss;
          if (b && (b.inkSeaInset ?? 0) >= 184.99 && b.phaseTransitionTimer <= 0) break;
        }

        const playerObj = (sim as any).player;
        const pRadius = playerObj.radius as number;
        const [px, py] = posFn(sim.arena.wallInset, pRadius);
        playerObj.x = px;
        playerObj.y = py;

        boss.hp = Math.floor(boss.maxHp / 3) + 1;
        hitBoss(sim, boss, 500);
        expect(sim.getSnapshot().boss?.phase).toBe(3);

        for (let t = 0; t < 120; t++) {
          sim.step(IDLE);
          if ((sim.getSnapshot().boss?.phaseTransitionTimer ?? 0) <= 0) break;
        }

        const snap = sim.getSnapshot();
        const safeMin = sim.arena.wallInset + (snap.boss!.inkSeaInset ?? 0) + pRadius;
        expect(snap.player.x, `${label} ${posLabel} player.x inside sanctuary`).toBeGreaterThanOrEqual(safeMin - 0.01);
        expect(snap.player.y, `${label} ${posLabel} player.y inside sanctuary`).toBeGreaterThanOrEqual(safeMin - 0.01);
      }
    }
  });

  it('[1.3 MAJOR] Lamp 7-10 preserves >= 0.08s post-expose neutral recovery gap on Pavilion P2 & Ink Sea Lord P2/P3', () => {
    const lamp7Mods = {
      bossHpMult: 1.25,
      bossAttackRateMult: 1.15,
    };
    const lamp10Mods = {
      bossHpMult: 1.25,
      bossAttackRateMult: 1.15,
      bossPhase3SpeedMult: 1.25,
    };

    // Thousand Lantern Pavilion Phase 2 (Lamp 10)
    const simPav = new CombatSim({
      seed: 'audit-1-3-pav',
      night: 14,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: lamp10Mods,
    });
    const pav = simPav.spawnBoss(THOUSAND_LANTERNS_ID);
    pav.hp = Math.floor(pav.maxHp * 0.5) + 1;
    hitBoss(simPav, pav, 500);
    let sawPavExpose = false;
    let pavAiTimerAtEnd = -1;
    for (let t = 0; t < 720; t++) {
      simPav.step(IDLE);
      const b = simPav.getSnapshot().boss;
      if (b && (b.exposeTimer ?? 0) > 0) {
        sawPavExpose = true;
      } else if (sawPavExpose) {
        pavAiTimerAtEnd = pav.aiTimer;
        break;
      }
    }
    expect(sawPavExpose).toBe(true);
    expect(pavAiTimerAtEnd).toBeGreaterThanOrEqual(0.08);

    // Ink Sea Lord Phase 2 (Lamp 7)
    const simSeaP2 = new CombatSim({
      seed: 'audit-1-3-sea-p2',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: lamp7Mods,
    });
    const seaP2 = simSeaP2.spawnBoss(INK_SEA_LORD_ID);
    seaP2.hp = Math.floor((seaP2.maxHp * 2) / 3) + 1;
    hitBoss(simSeaP2, seaP2, 500);
    for (let t = 0; t < 120; t++) {
      simSeaP2.step(IDLE);
      if ((simSeaP2.getSnapshot().boss?.phaseTransitionTimer ?? 0) <= 0) break;
    }
    let sawSeaP2Expose = false;
    let seaP2AiTimerAtEnd = -1;
    for (let t = 0; t < 720; t++) {
      simSeaP2.step(IDLE);
      const b = simSeaP2.getSnapshot().boss;
      if (b && (b.exposeTimer ?? 0) > 0) {
        sawSeaP2Expose = true;
      } else if (sawSeaP2Expose) {
        seaP2AiTimerAtEnd = seaP2.aiTimer;
        break;
      }
    }
    expect(sawSeaP2Expose).toBe(true);
    expect(seaP2AiTimerAtEnd).toBeGreaterThanOrEqual(0.08);

    // Ink Sea Lord Phase 3 (Lamp 10)
    const simSea = new CombatSim({
      seed: 'audit-1-3-sea',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: lamp10Mods,
    });
    const sea = simSea.spawnBoss(INK_SEA_LORD_ID);
    sea.hp = Math.floor((sea.maxHp * 2) / 3) + 1;
    hitBoss(simSea, sea, 500);
    for (let t = 0; t < 120; t++) {
      simSea.step(IDLE);
      if ((simSea.getSnapshot().boss?.phaseTransitionTimer ?? 0) <= 0) break;
    }
    sea.hp = Math.floor(sea.maxHp / 3) + 1;
    hitBoss(simSea, sea, 500);
    for (let t = 0; t < 120; t++) {
      simSea.step(IDLE);
      if ((simSea.getSnapshot().boss?.phaseTransitionTimer ?? 0) <= 0) break;
    }

    let sawSeaExpose = false;
    let seaAiTimerAtEnd = -1;
    for (let t = 0; t < 720; t++) {
      simSea.step(IDLE);
      const b = simSea.getSnapshot().boss;
      if (b && (b.exposeTimer ?? 0) > 0) {
        sawSeaExpose = true;
      } else if (sawSeaExpose) {
        seaAiTimerAtEnd = sea.aiTimer;
        break;
      }
    }
    expect(sawSeaExpose).toBe(true);
    expect(seaAiTimerAtEnd).toBeGreaterThanOrEqual(0.08);
  });

  // --- Axis 2: UI & Sightlines ---
  it('[2.2 + 2.3 MAJOR] Night Banner yields to Boss Phase Transition Banner & north offscreen compass clears both', () => {
    const sim = new CombatSim({
      seed: 'audit-2-2-compass',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
    });
    const boss = sim.spawnBoss(INK_SEA_LORD_ID);
    boss.x = 800;
    boss.y = 80;
    (sim as any).player.x = 800;
    (sim as any).player.y = 1120;

    // Step ~1.0s into the night so Night Opening Banner is normally visible during 0.50s-2.40s
    for (let t = 0; t < 60; t++) sim.step(IDLE);
    const scene = makeStubPhaserScene(1280, 720);
    const renderer = new ArenaRenderer(scene as any, sim.arena);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    // Before Boss phase transition: Night Opening Banner is visible AND north compass clears Night Banner bottom (104 + 112 = 216)
    renderer.render(sim.getSnapshot(), FIXED_DT, [], null);
    expect((renderer as any).nightBannerContainer.visible).toBe(true);
    expect((renderer as any).bossOffscreenVisible).toBe(true);
    expect(((renderer as any).bossOffscreenPosY as number) - 24).toBeGreaterThanOrEqual(104 + 112);

    // Trigger Boss Phase 2 transition while Night Opening Banner would still be active:
    // Night Banner MUST yield (visible=false) and north compass MUST clear Boss Phase Transition Banner bottom (104 + 102 = 206)
    boss.hp = Math.floor((boss.maxHp * 2) / 3) + 1;
    hitBoss(sim, boss, 500);
    expect(sim.getSnapshot().boss?.phaseTransitionTimer).toBeGreaterThan(0);

    renderer.render(sim.getSnapshot(), FIXED_DT, [], null);
    expect((renderer as any).bossPhaseBannerVisible).toBe(true);
    expect((renderer as any).nightBannerContainer.visible).toBe(false);
    const bannerBottom = 104 + 102;
    const compassY = (renderer as any).bossOffscreenPosY as number;
    expect((renderer as any).bossOffscreenVisible).toBe(true);
    expect(compassY - 24).toBeGreaterThanOrEqual(bannerBottom);
  });

  // --- Axis 3: Deterministic Replay ---
  it('[3.1 BLOCKER + 3.3 MAJOR] recordAutoDrawResume bumps totalTicks & ReplayRecorder.fromRecording/truncation prunes future autoDrawResumeTick', () => {
    // 3.3: Calling recordAutoDrawResume ahead of record() must produce parseable JSON
    const recAhead = new ReplayRecorder('audit-3-3', 'lantern_bearer', {
      pauseAutoDrawInitially: true,
    });
    recAhead.recordAutoDrawResume(5);
    expect(() => parseReplay(serializeReplay(recAhead.snapshot()))).not.toThrow();

    // 3.1: Truncating recording at curTick < autoDrawResumeTick must drop future resume tick
    const rec = new ReplayRecorder('audit-3-1', 'lantern_bearer', {
      pauseAutoDrawInitially: true,
    });
    for (let t = 1; t <= 400; t++) rec.record(t, IDLE);
    rec.recordAutoDrawResume(320);
    const src = rec.snapshot();
    const curTick = 100;
    const truncated = ReplayRecorder.fromRecording({
      ...src,
      totalTicks: curTick,
      entries: src.entries.filter((e) => e.tick <= curTick),
      nextNightTicks: undefined,
      shopTransitions: undefined,
    });
    const truncatedSnap = truncated.snapshot();
    expect(truncatedSnap.autoDrawResumeTick).toBeUndefined();
    expect(() => parseReplay(serializeReplay(truncatedSnap))).not.toThrow();
    // And later live resume at tick 150 MUST be recorded cleanly (not silently dropped!)
    for (let t = 101; t <= 150; t++) truncated.record(t, IDLE);
    truncated.recordAutoDrawResume(150);
    expect(truncated.snapshot().autoDrawResumeTick).toBe(150);
  });

  it('[3.2 BLOCKER] Boundary autoDrawResumeTick === totalTicks matches live stateHash bit-identically', () => {
    const simLive = new CombatSim({
      seed: 'audit-3-2-boundary',
      night: 1,
      pauseAutoDrawInitially: true,
    });
    const rec = new ReplayRecorder('audit-3-2-boundary', 'lantern_bearer', {
      pauseAutoDrawInitially: true,
    });
    for (let t = 1; t <= 120; t++) {
      rec.record(t, IDLE);
      simLive.step(IDLE);
    }
    simLive.setAutoDrawPaused(false);
    rec.recordAutoDrawResume(simLive.getTick()); // 120 === totalTicks
    const liveHash = simLive.getStateHash();

    const parsed = parseReplay(serializeReplay(rec.snapshot()));
    const player = new ReplayPlayer(parsed);
    const simRep = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      ...player.getInitialSetup(),
    });
    // Check both pre-step AND post-step (mirroring fixed ArenaScene.updateReplayFrame!)
    // Also verify helper on ReplayPlayer works cleanly at boundary tick
    for (let t = 0; t < player.getTotalTicks(); t++) {
      if (simRep.isAutoDrawPaused() && player.shouldResumeAutoDrawAtTick(t)) {
        simRep.setAutoDrawPaused(false);
      }
      simRep.step(player.getInputForTick(t + 1));
      if (simRep.isAutoDrawPaused() && player.shouldResumeAutoDrawAtTick(simRep.getTick())) {
        simRep.setAutoDrawPaused(false);
      }
      if (player.isComplete(simRep.getTick())) break;
    }
    expect(simRep.getStateHash()).toBe(liveHash);
  });

  it('[1.4 + 2.1 + 2.4 MAJOR] autoDrawPause/F9-cancel guards, Night-1 Shop dual-guide suppression, and Boss floor-zone & southern Ink Sea hand-dock occlusion', () => {
    // 1.4: Night 1 pauses auto-draw whenever onboarding is active (even with URL debug overrides), never on Nights 2+
    expect(resolveInitialAutoDrawPause(1, true)).toBe(true);
    expect(resolveInitialAutoDrawPause(1, false)).toBe(false);
    expect(resolveInitialAutoDrawPause(2, true)).toBe(false);

    // 1.4 (Stage-2 C4): Same-run F9 cancel on Night 1 AFTER autoDrawResumeTick must NOT reset guide to hidden-hand n1_move
    const afterResume = shouldResetOnboardingOnReplayCancel({
      wasExternalReplay: false,
      liveNight: 1,
      liveTick: 420,
      preReplayNight: 1,
      preReplayTick: 500,
      onboardingActive: true,
      liveAutoDrawPaused: false,
    });
    expect(afterResume.resetGuide).toBe(false);
    const beforeResume = shouldResetOnboardingOnReplayCancel({
      wasExternalReplay: false,
      liveNight: 1,
      liveTick: 120,
      preReplayNight: 1,
      preReplayTick: 500,
      onboardingActive: true,
      liveAutoDrawPaused: true,
    });
    expect(beforeResume.resetGuide).toBe(true);

    // 2.1: Suppress legacy n1_shop slip when Night-1 ShopUI 3-step guide is active; preserve n2_shop
    expect(shouldSuppressOnboardingSlipForShopGuide('shop', 1, true)).toBe(true);
    expect(shouldSuppressOnboardingSlipForShopGuide('shop', 1, false)).toBe(false);
    expect(shouldSuppressOnboardingSlipForShopGuide('shop', 2, true)).toBe(false);
    expect(shouldSuppressOnboardingSlipForShopGuide('combat', 1, true)).toBe(false);

    // 2.4: hasHandDockThreat triggers for Boss floor danger zones AND approaching southern Ink Sea shoreline
    const sim = new CombatSim({
      seed: 'audit-2-3-boss-zones',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
    });
    sim.spawnBoss(INK_SEA_LORD_ID);
    const snap = sim.getSnapshot();
    const dockSnap = {
      ...snap,
      enemies: [],
      projectiles: [],
      boss: {
        ...snap.boss!,
        aimLines: [],
        zones: [{ x: 800, y: 1050, radius: 130, progress: 0.5, active: false }],
      },
    };
    expect(hasHandDockThreat(dockSnap, 500, 1100, 960, 1160, sim.arena)).toBe(true);
    expect(hasHandDockThreat(dockSnap, 100, 300, 100, 300, sim.arena)).toBe(false);

    // Southern Ink Sea shoreline (1200 - 32 - 310 = 858):
    // When player approaches south (y=660, dock [835, 1020]), dock dims; when safe at center (y=600), stays crisp
    const seaDockSnapApproaching = {
      ...snap,
      enemies: [],
      projectiles: [],
      player: { ...snap.player, x: 800, y: 660 },
      boss: { ...snap.boss!, aimLines: [], zones: [], inkSeaInset: 310 },
    };
    expect(hasHandDockThreat(seaDockSnapApproaching, 340, 1260, 835, 1020, sim.arena)).toBe(true);
    const seaDockSnapCenter = {
      ...seaDockSnapApproaching,
      player: { ...snap.player, x: 800, y: 600 },
    };
    expect(hasHandDockThreat(seaDockSnapCenter, 340, 1260, 775, 960, sim.arena)).toBe(false);
  });
});
