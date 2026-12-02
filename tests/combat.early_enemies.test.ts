import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  ENEMY_DEFS,
  getNightWaveSpec,
  isFlyingEnemyKind,
  pickWaveSpawnBatch,
  type CombatSnapshot,
} from '../src/sim/combat';
import {
  ReplayPlayer,
  ReplayRecorder,
  SeededRng,
  parseReplay,
  serializeReplay,
} from '../src/sim/core';
import { ENEMY_VISUAL_SPECS, TEXTURE_KEYS } from '../src/render/InkTextures';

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

function createStubScene() {
  const generatedTextures = new Set<string>();
  const makeGraphics = () => {
    const ops = {
      fillRect: 0,
      strokeRect: 0,
      lineBetween: 0,
      fillTriangle: 0,
      strokePath: 0,
      fillPath: 0,
      fillCircle: 0,
      strokeCircle: 0,
      arc: 0,
    };
    const g = {
      ops,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { return g; },
      lineStyle() { return g; },
      fillRect() { ops.fillRect += 1; return g; },
      strokeRect() { ops.strokeRect += 1; return g; },
      fillRoundedRect() { ops.fillRect += 1; return g; },
      strokeRoundedRect() { ops.strokeRect += 1; return g; },
      fillCircle() { ops.fillCircle += 1; return g; },
      strokeCircle() { ops.strokeCircle += 1; return g; },
      fillEllipse() { return g; },
      strokeEllipse() { return g; },
      fillTriangle() { ops.fillTriangle += 1; return g; },
      strokeTriangle() { return g; },
      lineBetween() { ops.lineBetween += 1; return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { ops.arc += 1; return g; },
      closePath() { return g; },
      strokePath() { ops.strokePath += 1; return g; },
      fillPath() { ops.fillPath += 1; return g; },
      generateTexture(key: string) { generatedTextures.add(key); },
      destroy() {},
    };
    return g;
  };
  const makeDisplayObj = () => {
    const obj = {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      visible: true,
      alpha: 1,
      setDepth() { return obj; },
      setOrigin() { return obj; },
      setScrollFactor() { return obj; },
      setVisible() { return obj; },
      setAlpha() { return obj; },
      setPosition() { return obj; },
      setSize() { return obj; },
      setDisplaySize() { return obj; },
      setScale() { return obj; },
      setRotation() { return obj; },
      setTint() { return obj; },
      setTintFill() { return obj; },
      clearTint() { return obj; },
      setBlendMode() { return obj; },
      setTexture() { return obj; },
      setText() { return obj; },
      setColor() { return obj; },
      setStyle() { return obj; },
      setBackgroundColor() { return obj; },
      setFontSize() { return obj; },
      setStrokeStyle() { return obj; },
      setFillStyle() { return obj; },
      setPadding() { return obj; },
      setShadow() { return obj; },
      setWordWrapWidth() { return obj; },
      setFlipX() { return obj; },
      setFlipY() { return obj; },
      setAngle() { return obj; },
      setActive() { return obj; },
      setInteractive() { return obj; },
      on() { return obj; },
      off() { return obj; },
      add() { return obj; },
      getBounds() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
      destroy() {},
    };
    return obj;
  };

  return {
    generatedTextures,
    scene: {
      add: {
        graphics: () => makeGraphics(),
        image: () => makeDisplayObj(),
        rectangle: () => makeDisplayObj(),
        tileSprite: () => makeDisplayObj(),
        text: () => makeDisplayObj(),
        container: () => makeDisplayObj(),
      },
      textures: {
        exists: (k: string) => generatedTextures.has(k),
        createCanvas: (k: string) => {
          generatedTextures.add(k);
          return {
            getContext: () => ({
              clearRect() {},
              fillRect() {},
              strokeRect() {},
              roundRect() {},
              beginPath() {},
              closePath() {},
              moveTo() {},
              lineTo() {},
              arc() {},
              ellipse() {},
              quadraticCurveTo() {},
              bezierCurveTo() {},
              fill() {},
              stroke() {},
              clip() {},
              save() {},
              restore() {},
              translate() {},
              rotate() {},
              scale() {},
              createRadialGradient: () => ({ addColorStop() {} }),
              createLinearGradient: () => ({ addColorStop() {} }),
              setLineDash() {},
              fillText() {},
              strokeText() {},
            }),
            refresh() {},
          };
        },
      },
      scale: { width: 1280, height: 720 },
      cameras: {
        main: {
          width: 1280,
          height: 720,
          scrollX: 0,
          scrollY: 0,
          setBounds() {},
          centerOn() {},
          setScroll() {},
        },
      },
    } as unknown as Phaser.Scene,
  };
}

describe('Early/Mid-Game New Sumi-e Enemies Block 1 — Ink Frog (墨蛙) & Folding Fan (折扇傀)', () => {
  it('defines complete stats, flying flags, and visual specs for ink_frog and folding_fan', () => {
    expect(ENEMY_DEFS.ink_frog).toMatchObject({
      id: 'ink_frog',
      nameZh: '墨蛙',
      radius: 16,
      baseHp: 26,
      baseSpeed: 64,
      baseContactDamage: 9,
    });
    expect(ENEMY_DEFS.folding_fan).toMatchObject({
      id: 'folding_fan',
      nameZh: '折扇傀',
      radius: 18,
      baseHp: 30,
      baseSpeed: 82,
      baseContactDamage: 9,
    });
    expect(isFlyingEnemyKind('folding_fan')).toBe(true);
    expect(isFlyingEnemyKind('ink_frog')).toBe(false);
    expect(ENEMY_VISUAL_SPECS.ink_frog.key).toBe(TEXTURE_KEYS.ENEMY_INK_FROG);
    expect(ENEMY_VISUAL_SPECS.folding_fan.key).toBe(TEXTURE_KEYS.ENEMY_FOLDING_FAN);
  });

  it('generates both Canvas2D textures and renders zero-earcut crouch/fan telegraphs in ArenaRenderer', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);

    expect(stub.generatedTextures.has(TEXTURE_KEYS.ENEMY_INK_FROG)).toBe(true);
    expect(stub.generatedTextures.has(TEXTURE_KEYS.ENEMY_FOLDING_FAN)).toBe(true);

    const sim = new CombatSim({ seed: 'early-enemies-render-v1', night: 1, startingWeapons: [] });
    const frog = sim.spawnEnemy('ink_frog', 720, 560, false);
    frog.aiState = 'telegraph';
    frog.aiTimer = 0.25;
    frog.chargeDirX = 1;
    frog.chargeDirY = 0;

    const fan = sim.spawnEnemy('folding_fan', 960, 560, false);
    fan.aiState = 'telegraph';
    fan.aiTimer = 0.3;
    fan.chargeDirX = -1;
    fan.chargeDirY = 0;

    const snap: CombatSnapshot = sim.getSnapshot();
    renderer.render(snap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      hazardGraphics: { ops: Record<string, number> };
    };
    // Frog spring ring + 3 leap dashes + Fan 3-dart spread lines drawn with zero earcut
    expect(internal.hazardGraphics.ops.strokePath).toBeGreaterThanOrEqual(1);
    expect(internal.hazardGraphics.ops.lineBetween).toBeGreaterThanOrEqual(6);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.strokeCircle).toBe(0);
    expect(internal.hazardGraphics.ops.arc).toBe(0);

    renderer.destroy();
  });

  it('drives ink_frog crouch -> locked amphibious leap -> recovery and folding_fan arc-strafe -> 3-dart spread fan in CombatSim', () => {
    // 1) Ink Frog state cycle + amphibious jump over shallow_ink on Winding Pavilion
    const simFrog = new CombatSim({
      seed: 'frog-ai-v1',
      night: 1,
      arenaMapId: 'winding_pavilion',
      startingWeapons: [],
    });
    const pFrog = (simFrog as unknown as { player: { x: number; y: number; hp: number; maxHp: number } }).player;
    pFrog.x = 640;
    pFrog.y = 160; // inside stream_nw so leaping frog crosses shallow ink
    const frog = simFrog.spawnEnemy('ink_frog', 440, 160, { aiTimerOverride: 0.05 });

    let sawTelegraph = false;
    let sawCharge = false;
    let sawCooldown = false;
    let sawChaseAfterCooldown = false;
    let maxLeapSpeed = 0;
    let maxAbsLeapDirY = 0;
    let maxLeapYDrift = 0;

    for (let t = 0; t < 130; t++) {
      pFrog.hp = pFrog.maxHp;
      // Sidestep south during telegraph to verify locked leap direction
      if (frog.aiState === 'telegraph') {
        sawTelegraph = true;
        pFrog.y = 260;
      }
      simFrog.step({ moveX: 0, moveY: 0, dash: false });
      if (frog.aiState === 'charge') {
        sawCharge = true;
        maxLeapSpeed = Math.max(maxLeapSpeed, Math.hypot(frog.vx, frog.vy));
        maxAbsLeapDirY = Math.max(maxAbsLeapDirY, Math.abs(frog.chargeDirY));
        maxLeapYDrift = Math.max(maxLeapYDrift, Math.abs(frog.y - 160));
      }
      if (frog.aiState === 'cooldown') {
        sawCooldown = true;
      }
      if (sawCooldown && frog.aiState === 'chase') {
        sawChaseAfterCooldown = true;
      }
    }
    expect(sawTelegraph).toBe(true);
    expect(sawCharge).toBe(true);
    expect(sawCooldown).toBe(true);
    expect(sawChaseAfterCooldown).toBe(true);
    // Locked horizontal leap ignores the player's southward sidestep during crouch telegraph
    expect(maxAbsLeapDirY).toBeLessThan(1e-3);
    expect(maxLeapYDrift).toBeLessThan(8);
    // Amphibious leap skips 0.78x shallow_ink drag -> reaches ~3.25 * 64 = ~208 px/s!
    expect(maxLeapSpeed).toBeGreaterThan(200);

    // 1b) Ink Frog leaping head-first into a Winding Pavilion stone pillar terminates cleanly into cooldown
    const simFrogPillar = new CombatSim({
      seed: 'frog-pillar-v1',
      night: 1,
      arenaMapId: 'winding_pavilion',
      startingWeapons: [],
    });
    const pFP = (simFrogPillar as unknown as { player: { x: number; y: number } }).player;
    pFP.x = 760;
    pFP.y = 360;
    const pillarFrog = simFrogPillar.spawnEnemy('ink_frog', 495, 360);
    pillarFrog.aiState = 'charge';
    pillarFrog.aiTimer = 0.5;
    pillarFrog.chargeDirX = 1;
    pillarFrog.chargeDirY = 0;
    for (let t = 0; t < 15; t++) {
      simFrogPillar.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(pillarFrog.aiState).toBe('cooldown');

    // 2) Folding Fan arc-strafe -> 0.70s windup -> 3-dart spread fan (5 darts for N4+ elite)
    const simFan = new CombatSim({
      seed: 'fan-ai-v1',
      night: 2,
      startingWeapons: [],
    });
    const pFan = (simFan as unknown as { player: { x: number; y: number; hp: number; maxHp: number } }).player;
    pFan.x = 800;
    pFan.y = 600;
    const fan = simFan.spawnEnemy('folding_fan', 520, 600, { aiTimerOverride: 0.05 });

    let fanTelegraphed = false;
    let maxEnemyBullets = 0;
    for (let t = 0; t < 60; t++) {
      pFan.hp = pFan.maxHp;
      simFan.step({ moveX: 0, moveY: 0, dash: false });
      if (fan.aiState === 'telegraph') fanTelegraphed = true;
      const enemyProjs = simFan.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy');
      if (enemyProjs.length > maxEnemyBullets) {
        maxEnemyBullets = enemyProjs.length;
      }
    }
    expect(fanTelegraphed).toBe(true);
    expect(maxEnemyBullets).toBe(3);

    // Elite Folding Fan on Night 4+ fires a 5-dart spread fan
    const simEliteFan = new CombatSim({
      seed: 'fan-elite-v1',
      night: 4,
      startingWeapons: [],
    });
    const pEF = (simEliteFan as unknown as { player: { x: number; y: number; hp: number; maxHp: number } }).player;
    pEF.x = 800;
    pEF.y = 600;
    simEliteFan.spawnEnemy('folding_fan', 520, 600, { elite: true, aiTimerOverride: 0.05 });
    let eliteBullets = 0;
    for (let t = 0; t < 60; t++) {
      pEF.hp = pEF.maxHp;
      simEliteFan.step({ moveX: 0, moveY: 0, dash: false });
      eliteBullets = Math.max(
        eliteBullets,
        simEliteFan.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length,
      );
    }
    expect(eliteBullets).toBe(5);
  });

  it('integrates ink_frog (N1 p>=0.35) & folding_fan (N2 p>=0.42) with exact weight sum 100, onboarding gates, and bit-identical Replay', () => {
    // All non-boss early/mid nights sum strictly to 100 and protect onboarding opening gates
    for (let n = 1; n <= 7; n++) {
      const spec = getNightWaveSpec(n);
      const sum = spec.enemyPool.reduce((acc, e) => acc + e.weight, 0);
      expect(sum).toBe(100);
    }

    // Night 1: 0..34% strictly ink_spirit opener; >= 35% ink_frog enters
    const spec1 = getNightWaveSpec(1);
    const rng1 = new SeededRng('n1-early-gate');
    for (let i = 0; i < 60; i++) {
      expect(pickWaveSpawnBatch(spec1, 0.2, 0, rng1)?.kind).toBe('ink_spirit');
    }
    const n1Mid = new Set<string>();
    for (let i = 0; i < 120; i++) {
      n1Mid.add(pickWaveSpawnBatch(spec1, 0.4, 0, rng1)!.kind);
    }
    expect(n1Mid.has('ink_frog')).toBe(true);

    // Night 2: 0..21% strictly ink_spirit opener; >= 42% folding_fan enters
    const spec2 = getNightWaveSpec(2);
    const rng2 = new SeededRng('n2-early-gate');
    for (let i = 0; i < 60; i++) {
      expect(pickWaveSpawnBatch(spec2, 0.1, 0, rng2)?.kind).toBe('ink_spirit');
    }
    const n2Late = new Set<string>();
    for (let i = 0; i < 200; i++) {
      n2Late.add(pickWaveSpawnBatch(spec2, 0.65, 0, rng2)!.kind);
    }
    expect(n2Late.has('ink_frog')).toBe(true);
    expect(n2Late.has('folding_fan')).toBe(true);

    // Night 6 has full 10-species roster; Night 7 Paper Judge escorts include folding_fan & ink_frog
    expect(new Set(getNightWaveSpec(6).enemyPool.map((e) => e.kind)).size).toBe(10);
    const n7Kinds = new Set(getNightWaveSpec(7).enemyPool.map((e) => e.kind));
    expect(n7Kinds.has('folding_fan')).toBe(true);
    expect(n7Kinds.has('ink_frog')).toBe(true);

    // Nights 8..20: every entry weight is a positive integer and all non-Boss nights retain all 10 species
    for (let n = 8; n <= 20; n++) {
      const spec = getNightWaveSpec(n);
      for (const entry of spec.enemyPool) {
        expect(Number.isInteger(entry.weight) && entry.weight > 0).toBe(true);
      }
      if (!spec.isBossNight) {
        expect(new Set(spec.enemyPool.map((e) => e.kind)).size).toBe(10);
      }
    }

    // Deterministic Replay round-trip on Night 4 (p=0 spawns both ink_frog & folding_fan with live AI execution)
    const seed = 'early-enemies-replay-n4-v1';
    const replaySetup = { night: 4, startingStats: { maxHp: 600, armor: 12 } };
    const live = new CombatSim({
      seed,
      night: replaySetup.night,
      walkerId: 'lantern_bearer',
      startingStats: replaySetup.startingStats,
    });
    const rec = new ReplayRecorder(seed, 'lantern_bearer', replaySetup);
    let sawFrog = false;
    let sawFan = false;
    for (let t = 0; t < 720; t++) {
      const inp = { moveX: Math.cos(t * 0.05), moveY: Math.sin(t * 0.05), dash: t === 120 };
      rec.record(live.getTick() + 1, inp);
      live.step(inp);
      const enemies = live.getSnapshot().enemies;
      for (let i = 0; i < enemies.length; i++) {
        if (enemies[i]!.kind === 'ink_frog') sawFrog = true;
        if (enemies[i]!.kind === 'folding_fan') sawFan = true;
      }
    }
    expect(live.getSnapshot().phase).toBe('combat');
    expect(sawFrog).toBe(true);
    expect(sawFan).toBe(true);
    const parsed = parseReplay(serializeReplay(rec.snapshot()));
    const replaySim = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      night: parsed.initialSetup?.night,
      startingStats: parsed.initialSetup?.startingStats,
    });
    const player = new ReplayPlayer(parsed);
    for (let t = 1; t <= parsed.totalTicks; t++) {
      replaySim.step(player.getInputForTick(t));
    }
    expect(replaySim.getStateHash()).toBe(live.getStateHash());
  });
});
