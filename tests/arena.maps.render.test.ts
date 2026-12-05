import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import {
  BAMBOO_GROVE_ARENA_CONFIG,
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  WINDING_PAVILION_ARENA_CONFIG,
  type CombatSnapshot,
} from '../src/sim/combat';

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
  let imageDestroyedCount = 0;
  const generatedTextureKeys: string[] = [];
  const textureSet = new Set<string>();
  const setBoundsCalls: Array<{ x: number; y: number; w: number; h: number }> = [];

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
      fillEllipse: 0,
      arc: 0,
    };
    const g = {
      ops,
      visible: true,
      depth: 0,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        return g;
      },
      setDepth(d: number) { g.depth = d; return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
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
      fillEllipse() { ops.fillEllipse += 1; return g; },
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
      generateTexture(key: string) {
        generatedTextureKeys.push(key);
        textureSet.add(key);
      },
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
      setVisible(v: boolean) { obj.visible = v; return obj; },
      setAlpha(a: number) { obj.alpha = a; return obj; },
      setPosition(x: number, y: number) { obj.x = x; obj.y = y; return obj; },
      setSize(w: number, h: number) { obj.width = w; obj.height = h; return obj; },
      setDisplaySize(w: number, h: number) { obj.width = w; obj.height = h; return obj; },
      setScale() { return obj; },
      setRotation() { return obj; },
      setTint() { return obj; },
      setTintFill() { return obj; },
      clearTint() { return obj; },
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
      getBounds() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
      setBlendMode() { return obj; },
      texture: { key: '' },
      setTexture(key?: string) {
        if (typeof key === 'string') obj.texture.key = key;
        return obj;
      },
      setText() { return obj; },
      setColor() { return obj; },
      setStyle() { return obj; },
      setBackgroundColor() { return obj; },
      setFontSize() { return obj; },
      add() { return obj; },
      destroy() { imageDestroyedCount += 1; },
    };
    return obj;
  };

  const scene = {
    add: {
      graphics: () => makeGraphics(),
      image: () => makeDisplayObj(),
      rectangle: () => makeDisplayObj(),
      tileSprite: () => makeDisplayObj(),
      text: () => makeDisplayObj(),
      container: () => makeDisplayObj(),
    },
    textures: {
      exists: (k: string) => textureSet.has(k),
      createCanvas: () => ({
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
      }),
    },
    scale: {
      width: 1280,
      height: 720,
    },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        scrollX: 0,
        scrollY: 0,
        setBounds(x: number, y: number, w: number, h: number) {
          setBoundsCalls.push({ x, y, w, h });
        },
        centerOn() {},
        setScroll() {},
      },
    },
  };

  return {
    scene: scene as unknown as Phaser.Scene,
    generatedTextureKeys,
    setBoundsCalls,
    getImageDestroyedCount: () => imageDestroyedCount,
  };
}

describe('Map #2 「曲水墨庭」 Block 3 — ArenaRenderer zero-earcut visuals & SynthAudio pillar block SFX', () => {
  it('renders Winding Pavilion streams, bridges, 4 stone pillars, wading ripples, and pillar_block shockwaves with zero earcut and clean setArena() map switching', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);

    const internal = renderer as unknown as {
      courtyardGraphics: { ops: Record<string, number> };
      hazardGraphics: { ops: Record<string, number> };
      fxGraphics: { ops: Record<string, number> };
      cornerLanterns: Array<{ x: number; y: number }>;
    };

    // Courtyard starts with 8 perimeter lanterns, legacy courtyard-keyed texture, and 1600+56 camera bounds
    expect(internal.cornerLanterns.length).toBe(8);
    expect(stub.generatedTextureKeys.some((k) => k === 'courtyard_arch_1600x1200_48')).toBe(true);
    expect(stub.setBoundsCalls.length).toBeGreaterThanOrEqual(1);
    expect(stub.setBoundsCalls[stub.setBoundsCalls.length - 1]!.w).toBe(1600 + 56);

    // Switching to Winding Pavilion destroys previous glows cleanly, bakes distinct texture, updates camera bounds to 1840+56, and adds 4 pillar crown glows (= 12 total)
    const destroyedBefore = stub.getImageDestroyedCount();
    const boundsBefore = stub.setBoundsCalls.length;
    renderer.setArena(WINDING_PAVILION_ARENA_CONFIG);
    expect(stub.getImageDestroyedCount()).toBeGreaterThanOrEqual(destroyedBefore + 9); // 8 old glows + 1 old baked image
    expect(internal.cornerLanterns.length).toBe(12);
    expect(stub.generatedTextureKeys.some((k) => k.includes('courtyard_arch_winding_pavilion_1840x1080'))).toBe(true);
    expect(stub.setBoundsCalls.length).toBeGreaterThan(boundsBefore);
    const pavilionBounds = stub.setBoundsCalls[stub.setBoundsCalls.length - 1]!;
    expect(pavilionBounds.w).toBe(1840 + 56);
    expect(pavilionBounds.h).toBeGreaterThanOrEqual(1080 + 56);

    // Render live Winding Pavilion snapshot with wading player + pillar_block shockwave -> zero earcut!
    const sim = new CombatSim({
      seed: 'wp-render-v1',
      arenaMapId: 'winding_pavilion',
      walkerId: 'formation_master',
    });
    const baseSnap = sim.getSnapshot();
    const snap: CombatSnapshot = {
      ...baseSnap,
      player: { ...baseSnap.player, x: 420, y: 160, dashActiveTimer: 0 }, // inside stream_nw
      shockwaves: [
        {
          id: 777,
          kind: 'pillar_block',
          x: 570,
          y: 360,
          radius: 26,
          timer: 0.14,
          duration: 0.22,
        },
      ],
    };

    renderer.render(snap, 1 / 60, [], null);
    // Stream currents + wading ripples rendered on hazardGraphics with zero earcut
    expect(internal.hazardGraphics.ops.lineBetween).toBeGreaterThanOrEqual(12);
    expect(internal.hazardGraphics.ops.strokePath).toBeGreaterThanOrEqual(2);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.strokeCircle).toBe(0);
    expect(internal.hazardGraphics.ops.arc).toBe(0);

    // pillar_block shockwave rendered on fxGraphics with zero earcut
    expect(internal.fxGraphics.ops.strokePath).toBeGreaterThanOrEqual(2);
    expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(4);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.strokeCircle).toBe(0);
    expect(internal.fxGraphics.ops.arc).toBe(0);

    // Switching back to courtyard resets lantern count to 8 and restores 1600+56 camera bounds cleanly
    renderer.setArena(DEFAULT_ARENA_CONFIG);
    expect(internal.cornerLanterns.length).toBe(8);
    expect(stub.setBoundsCalls[stub.setBoundsCalls.length - 1]!.w).toBe(1600 + 56);
    renderer.destroy();
  });

  it('plays finite rate-limited stone thud SFX in SynthAudio on pillar_block shockwaves and ignores negative/NaN currentTime', () => {
    let oscCount = 0;
    let noiseCount = 0;
    const ramps: Array<{ kind: string; v: number; t: number }> = [];
    const makeParam = () => ({
      value: 0,
      setValueAtTime(v: number, t: number) { ramps.push({ kind: 'set', v, t }); },
      linearRampToValueAtTime(v: number, t: number) { ramps.push({ kind: 'lin', v, t }); },
      exponentialRampToValueAtTime(v: number, t: number) { ramps.push({ kind: 'exp', v, t }); },
      setTargetAtTime() {},
    });
    const fakeCtx = {
      currentTime: 3.0,
      state: 'running' as AudioContextState,
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createGain: () => ({ gain: makeParam(), connect() {}, disconnect() {} }),
      createBiquadFilter: () => ({ type: 'bandpass', Q: makeParam(), frequency: makeParam(), connect() {} }),
      createBufferSource: () => {
        noiseCount += 1;
        return { buffer: null, connect() {}, start() {}, stop() {} };
      },
      createOscillator: () => {
        oscCount += 1;
        return { type: 'triangle', frequency: makeParam(), connect() {}, start() {}, stop() {} };
      },
    };

    const prevCtx = (globalThis as { AudioContext?: unknown }).AudioContext;
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockCtor() {
      return fakeCtx;
    };
    const audio = new SynthAudio();
    try {
      audio.unlock();
      audio.handleShockwaves([
        { id: 1, kind: 'pillar_block', x: 570, y: 360, radius: 26, timer: 0.22, duration: 0.22 },
      ]);
      expect(oscCount).toBe(1);
      expect(noiseCount).toBe(1);
      for (const r of ramps) {
        expect(Number.isFinite(r.v) && Number.isFinite(r.t) && r.t >= 0).toBe(true);
        if (r.kind === 'exp') expect(r.v).toBeGreaterThan(0);
      }

      // Rate-limited within 0.065s window
      fakeCtx.currentTime = 3.03;
      audio.handleShockwaves([
        { id: 2, kind: 'pillar_block', x: 570, y: 360, radius: 26, timer: 0.22, duration: 0.22 },
      ]);
      expect(oscCount).toBe(1);

      // Fires again after cooldown
      fakeCtx.currentTime = 3.12;
      audio.handleShockwaves([
        { id: 3, kind: 'pillar_block', x: 570, y: 360, radius: 26, timer: 0.22, duration: 0.22 },
      ]);
      expect(oscCount).toBe(2);

      // Blocks negative / NaN currentTime safely
      fakeCtx.currentTime = Number.NaN;
      audio.playPillarBlock();
      fakeCtx.currentTime = -1;
      audio.playPillarBlock();
      expect(oscCount).toBe(2);
    } finally {
      audio.destroy();
      if (prevCtx === undefined) {
        delete (globalThis as { AudioContext?: unknown }).AudioContext;
      } else {
        (globalThis as { AudioContext?: unknown }).AudioContext = prevCtx;
      }
    }
  });

  it('renders reactive pillar block glow, drifting bamboo leaves, and grounded-only enemy wading ripples with zero earcut & clean low-quality/reset behavior', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, WINDING_PAVILION_ARENA_CONFIG);
    const internal = renderer as unknown as {
      hazardGraphics: { ops: Record<string, number> };
      pillarFlashTimers: number[];
    };

    const sim = new CombatSim({
      seed: 'wp-living-atmosphere-v1',
      night: 2,
      arenaMapId: 'winding_pavilion',
      startingWeapons: [],
    });
    // Keep player on dry center so only stream/pillar/enemy effects are measured
    const snapBase = sim.getSnapshot();
    const dryPlayer = { ...snapBase.player, x: 920, y: 540, dashActiveTimer: 0 };

    // 1) High-quality baseline: drifting bamboo leaves (8 fillRects across 4 streams) + 4 breathing lantern crowns
    renderer.render({ ...snapBase, player: dryPlayer, shockwaves: [] }, 1 / 60, [], null);
    const baseFillRect = internal.hazardGraphics.ops.fillRect;
    const baseFillTri = internal.hazardGraphics.ops.fillTriangle;
    const baseStrokePath = internal.hazardGraphics.ops.strokePath;
    expect(baseFillRect).toBeGreaterThanOrEqual(8);
    expect(baseFillTri).toBeGreaterThanOrEqual(4 * 6); // 4 pillars × (8 - 2) triangle-fan octagon crown
    expect(baseStrokePath).toBe(0);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.strokeCircle).toBe(0);
    expect(internal.hazardGraphics.ops.arc).toBe(0);

    // 2) Enemy projectile blocked by pillar_nw (570, 360) triggers reactive lantern flare + jade guard ring
    renderer.render(
      {
        ...snapBase,
        player: dryPlayer,
        shockwaves: [
          { id: 91, kind: 'pillar_block', x: 562, y: 364, radius: 26, timer: 0.22, duration: 0.22 },
        ],
      },
      1 / 60,
      [],
      null,
    );
    expect(internal.pillarFlashTimers[0]).toBeCloseTo(0.55, 2);
    expect(internal.pillarFlashTimers[1]).toBe(0);
    expect(internal.hazardGraphics.ops.strokePath).toBe(1); // jade guard ring on pillar_nw
    expect(internal.hazardGraphics.ops.fillTriangle).toBeGreaterThan(baseFillTri);

    // resetTransientVfx() clears pillar flash timers cleanly
    renderer.resetTransientVfx(dryPlayer.x, dryPlayer.y);
    expect(internal.pillarFlashTimers.every((t) => t === 0)).toBe(true);

    // 3) Grounded wading enemy draws water ripple; flying folding_fan & leaping ink_frog do NOT
    const spirit = sim.spawnEnemy('ink_spirit', 520, 160, false); // grounded in stream_nw -> +1 wading ring
    const fan = sim.spawnEnemy('folding_fan', 580, 160, false); // flying -> 0 wading ring
    const frog = sim.spawnEnemy('ink_frog', 640, 160, false);
    frog.aiState = 'charge'; // airborne leap over shallow_ink -> 0 wading ring (only leap shadow)
    frog.aiTimer = 0.14;
    frog.chargeDirX = 1;
    frog.chargeDirY = 0;

    // Measure with only flying fan + leaping frog first (wait: frog charge shadow draws 1 strokeRingFast on !isLow)
    renderer.setGraphicsQuality('low');
    renderer.render(
      {
        ...sim.getSnapshot(),
        player: dryPlayer,
        enemies: [fan, frog],
        shockwaves: [],
      },
      1 / 60,
      [],
      null,
    );
    const lowNoWadeStrokes = internal.hazardGraphics.ops.strokePath;
    // Low quality skips drifting bamboo leaves & idle pillar crowns
    expect(internal.hazardGraphics.ops.fillRect).toBe(0);
    expect(lowNoWadeStrokes).toBe(0);

    // Adding grounded ink_spirit inside stream_nw adds exactly +1 wading ring!
    renderer.render(
      {
        ...sim.getSnapshot(),
        player: dryPlayer,
        enemies: [spirit, fan, frog],
        shockwaves: [],
      },
      1 / 60,
      [],
      null,
    );
    expect(internal.hazardGraphics.ops.strokePath).toBe(1);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.strokeCircle).toBe(0);
    expect(internal.hazardGraphics.ops.arc).toBe(0);

    // On low quality, an active pillar_block flare STILL renders crisp feedback
    renderer.render(
      {
        ...sim.getSnapshot(),
        player: dryPlayer,
        enemies: [],
        shockwaves: [
          { id: 92, kind: 'pillar_block', x: 1270, y: 720, radius: 26, timer: 0.22, duration: 0.22 },
        ],
      },
      1 / 60,
      [],
      null,
    );
    expect(internal.pillarFlashTimers[3]).toBeCloseTo(0.55, 2);
    expect(internal.hazardGraphics.ops.strokePath).toBe(1);

    renderer.destroy();
  });
});

describe('Map #3 「墨竹寒庭」 Block 2 — Sumi-e Bamboo & Frost Rendering + Frost/Bamboo SFX', () => {
  it('bakes distinct bamboo_grove texture, preserves 8 perimeter lanterns, switches cleanly across all 3 maps, and renders frost-glide & bamboo deflect cues with zero earcut', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number> };
        fxGraphics: { ops: Record<string, number> };
        cornerLanterns: Array<{ x: number; y: number }>;
        pillarFlashTimers: number[];
      };

      // 1) Switch courtyard -> bamboo_grove: bakes distinct 1720x1280 texture, keeps 8 perimeter lanterns (no amber glows on bamboo clumps!), updates camera bounds
      renderer.setArena(BAMBOO_GROVE_ARENA_CONFIG);
      expect(internal.cornerLanterns.length).toBe(8);
      expect(
        stub.generatedTextureKeys.some((k) =>
          k.includes('courtyard_arch_bamboo_grove_1720x1280'),
        ),
      ).toBe(true);
      const groveBounds = stub.setBoundsCalls[stub.setBoundsCalls.length - 1]!;
      expect(groveBounds.w).toBe(1720 + 56);
      expect(groveBounds.h).toBeGreaterThanOrEqual(1280 + 56);

      // 2) Live render with player gliding in frost_west (190, 500) + pillar_block shockwave at bamboo_w (376, 640)
      const sim = new CombatSim({
        seed: 'bg-render-v1',
        night: 2,
        arenaMapId: 'bamboo_grove',
        startingWeapons: [],
      });
      const baseSnap = sim.getSnapshot();
      const frostPlayer = {
        ...baseSnap.player,
        x: 190,
        y: 500,
        vx: 0,
        vy: -220,
        dashActiveTimer: 0,
      };
      const dryPlayer = {
        ...baseSnap.player,
        x: 860,
        y: 640,
        vx: 0,
        vy: 0,
        dashActiveTimer: 0,
      };

      // High-quality frame with frost player + bamboo_w block
      renderer.render(
        {
          ...baseSnap,
          player: frostPlayer,
          enemies: [],
          shockwaves: [
            {
              id: 501,
              kind: 'pillar_block',
              x: 376,
              y: 640,
              radius: 30,
              timer: 0.2,
              duration: 0.22,
            },
          ],
        },
        1 / 60,
        [],
        null,
      );
      expect(internal.pillarFlashTimers[2]).toBeCloseTo(0.55, 2); // bamboo_w is index 2
      expect(internal.hazardGraphics.ops.lineBetween).toBeGreaterThanOrEqual(12); // frost wind streaks + bamboo leaves + wake + deflect ticks
      expect(internal.hazardGraphics.ops.strokePath).toBeGreaterThanOrEqual(2); // player frost ring + bamboo jade guard ring
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);
      expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
      expect(internal.hazardGraphics.ops.strokeCircle).toBe(0);
      expect(internal.hazardGraphics.ops.arc).toBe(0);
      expect(internal.fxGraphics.ops.strokePath).toBeGreaterThanOrEqual(2);
      expect(internal.fxGraphics.ops.fillCircle).toBe(0);
      expect(internal.fxGraphics.ops.strokeCircle).toBe(0);
      expect(internal.fxGraphics.ops.arc).toBe(0);

      // 3) Grounded ink_spirit inside frost_west gets frost-glide ring on medium/high (capped at 0 on low); flying folding_fan & leaping ink_frog do NOT
      renderer.resetTransientVfx(dryPlayer.x, dryPlayer.y);
      expect(internal.pillarFlashTimers.every((t) => t === 0)).toBe(true);

      const spirit = sim.spawnEnemy('ink_spirit', 190, 560, false);
      const fan = sim.spawnEnemy('folding_fan', 190, 620, false);
      const frog = sim.spawnEnemy('ink_frog', 190, 680, false);
      frog.aiState = 'charge';
      frog.aiTimer = 0.14;
      frog.chargeDirX = 0;
      frog.chargeDirY = 1;

      renderer.setGraphicsQuality('low');
      renderer.render(
        { ...sim.getSnapshot(), player: dryPlayer, enemies: [fan, frog], shockwaves: [] },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokePath).toBe(0);

      // Low quality caps enemy terrain ripples at 0 (for max FPS), while player frost ring STILL draws!
      renderer.render(
        { ...sim.getSnapshot(), player: frostPlayer, enemies: [spirit, fan, frog], shockwaves: [] },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokePath).toBe(1);

      // Medium/high quality adds grounded ink_spirit frost ring (+1) while skipping fan & leaping frog
      renderer.setGraphicsQuality('medium');
      renderer.render(
        { ...sim.getSnapshot(), player: dryPlayer, enemies: [fan, frog], shockwaves: [] },
        1 / 60,
        [],
        null,
      );
      const medNoGroundStrokes = internal.hazardGraphics.ops.strokePath;
      renderer.render(
        { ...sim.getSnapshot(), player: dryPlayer, enemies: [spirit, fan, frog], shockwaves: [] },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokePath).toBe(medNoGroundStrokes + 1);
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);

      // 4) Clean map switching bamboo_grove -> winding_pavilion (12 lanterns) -> courtyard (8 lanterns)
      renderer.setGraphicsQuality('high');
      renderer.setArena(WINDING_PAVILION_ARENA_CONFIG);
      expect(internal.cornerLanterns.length).toBe(12);
      renderer.setArena(DEFAULT_ARENA_CONFIG);
      expect(internal.cornerLanterns.length).toBe(8);
    } finally {
      renderer.destroy();
    }
  });

  it('dispatches playFrostGlideStep & playBambooBlock on bamboo_grove with rate limits, NaN guards, null-noise safety, and resetTransient() re-arm', () => {
    const oscStarts: number[] = [];
    const oscStops: number[] = [];
    const freqStarts: number[] = [];
    let noiseCount = 0;
    const ramps: Array<{ kind: string; v: number; t: number }> = [];
    const makeParam = (trackFreq = false) => ({
      value: 0,
      setValueAtTime(v: number, t: number) {
        ramps.push({ kind: 'set', v, t });
        if (trackFreq) freqStarts.push(v);
      },
      linearRampToValueAtTime(v: number, t: number) {
        ramps.push({ kind: 'lin', v, t });
      },
      exponentialRampToValueAtTime(v: number, t: number) {
        ramps.push({ kind: 'exp', v, t });
      },
      setTargetAtTime() {},
    });
    const fakeCtx = {
      currentTime: 4.0,
      state: 'running' as AudioContextState,
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createGain: () => ({ gain: makeParam(false), connect() {}, disconnect() {} }),
      createBiquadFilter: () => ({ type: 'highpass', Q: makeParam(false), frequency: makeParam(false), connect() {} }),
      createBufferSource: () => {
        noiseCount += 1;
        return { buffer: null, connect() {}, start() {}, stop() {} };
      },
      createOscillator: () => ({
        type: 'sine',
        frequency: makeParam(true),
        connect() {},
        start(t = 0) { oscStarts.push(t); },
        stop(t = 0) { oscStops.push(t); },
      }),
    };

    const prevCtx = (globalThis as { AudioContext?: unknown }).AudioContext;
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockCtor() {
      return fakeCtx;
    };
    const audio = new SynthAudio();
    try {
      audio.unlock();
      const sim = new CombatSim({ seed: 'bg-sfx-v1', arenaMapId: 'bamboo_grove' });
      const snap = sim.getSnapshot();

      // 1) Walking in frost_west dispatches playFrostGlideStep (1174.66Hz sine + highpass whisper), NOT shallow_ink wade
      const frostPlayer = { ...snap.player, x: 190, y: 500, vx: 0, vy: -200, dashActiveTimer: 0 };
      audio.handleEarlyEnemiesAndTerrain([], frostPlayer, BAMBOO_GROVE_ARENA_CONFIG, 'combat');
      expect(oscStarts.length).toBe(1);
      expect(noiseCount).toBe(1);
      expect(freqStarts[0]).toBeCloseTo(1174.66, 1);

      // Rate-limited within 0.28s
      fakeCtx.currentTime = 4.15;
      audio.handleEarlyEnemiesAndTerrain([], frostPlayer, BAMBOO_GROVE_ARENA_CONFIG, 'combat');
      expect(oscStarts.length).toBe(1);

      // 2) pillar_block on bamboo_grove dispatches playBambooBlock (2 oscs: 587.33Hz + 1174.66Hz + bandpass snap)
      fakeCtx.currentTime = 4.5;
      audio.handleShockwaves(
        [{ id: 10, kind: 'pillar_block', x: 376, y: 640, radius: 30, timer: 0.22, duration: 0.22 }],
        BAMBOO_GROVE_ARENA_CONFIG,
      );
      expect(oscStarts.length).toBe(3);
      expect(freqStarts[1]).toBeCloseTo(587.33, 1);
      expect(freqStarts[2]).toBeCloseTo(1174.66, 1);
      expect(noiseCount).toBe(2);

      // Rate-limited within 0.11s
      fakeCtx.currentTime = 4.55;
      audio.handleShockwaves(
        [{ id: 11, kind: 'pillar_block', x: 376, y: 640, radius: 30, timer: 0.22, duration: 0.22 }],
        BAMBOO_GROVE_ARENA_CONFIG,
      );
      expect(oscStarts.length).toBe(3);

      // 3) Arm frost-glide cooldown at t=4.55, then verify null noiseBuffer fallback + resetTransient() re-arms BOTH cues immediately
      audio.playFrostGlideStep();
      expect(oscStarts.length).toBe(4);
      audio.playFrostGlideStep(); // suppressed inside 0.28s cooldown
      expect(oscStarts.length).toBe(4);
      (audio as unknown as { noiseBuffer: unknown }).noiseBuffer = null;
      audio.resetTransient();
      audio.playFrostGlideStep();
      audio.playBambooBlock();
      expect(oscStarts.length).toBe(7);
      expect(noiseCount).toBe(3);

      // 4) All WebAudio bounds strictly finite, start < stop, positive exp ramps
      expect(oscStarts.length).toBe(oscStops.length);
      for (let i = 0; i < oscStarts.length; i++) {
        expect(oscStarts[i]!).toBeLessThan(oscStops[i]!);
      }
      for (const r of ramps) {
        expect(Number.isFinite(r.v) && Number.isFinite(r.t) && r.t >= 0).toBe(true);
        if (r.kind === 'exp') expect(r.v).toBeGreaterThan(0);
      }

      // 5) NaN / negative currentTime safely no-ops
      const countBeforeInvalid = oscStarts.length;
      fakeCtx.currentTime = Number.NaN;
      audio.playFrostGlideStep();
      audio.playBambooBlock();
      fakeCtx.currentTime = -2;
      audio.playFrostGlideStep();
      audio.playBambooBlock();
      expect(oscStarts.length).toBe(countBeforeInvalid);
    } finally {
      audio.destroy();
      if (prevCtx === undefined) {
        delete (globalThis as { AudioContext?: unknown }).AudioContext;
      } else {
        (globalThis as { AudioContext?: unknown }).AudioContext = prevCtx;
      }
    }
  });
});
