import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_NIGHT,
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
import {
  computeBuildPausePillTopPx,
  planOverlayRectMeasurements,
} from '../src/scenes/ArenaScene';
import {
  injectOnboardingStyles,
  ONBOARDING_STYLE_ELEMENT_ID,
} from '../src/scenes/OnboardingGuide';

interface StubGraphicsOps {
  fillCircle: number;
  fillEllipse: number;
  fillRoundedRect: number;
  fillPath: number;
  fillTriangle: number;
  lineBetween: number;
  strokePath: number;
}

function createStubScene(width = 1280, height = 720) {
  const makeGraphics = () => {
    const ops: StubGraphicsOps = {
      fillCircle: 0,
      fillEllipse: 0,
      fillRoundedRect: 0,
      fillPath: 0,
      fillTriangle: 0,
      lineBetween: 0,
      strokePath: 0,
    };
    const g = {
      ops,
      visible: true,
      depth: 0,
      scrollFactorX: 1,
      scrollFactorY: 1,
      resetCounters() {
        ops.fillCircle = 0;
        ops.fillEllipse = 0;
        ops.fillRoundedRect = 0;
        ops.fillPath = 0;
        ops.fillTriangle = 0;
        ops.lineBetween = 0;
        ops.strokePath = 0;
      },
      clear() { g.resetCounters(); return g; },
      setDepth(d: number) { g.depth = d; return g; },
      setScrollFactor(x: number, y?: number) {
        g.scrollFactorX = x;
        g.scrollFactorY = y ?? x;
        return g;
      },
      setVisible(v: boolean) { g.visible = v; return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { return g; },
      lineStyle() { return g; },
      fillRect() { return g; },
      strokeRect() { return g; },
      fillRoundedRect() { ops.fillRoundedRect += 1; return g; },
      strokeRoundedRect() { return g; },
      fillCircle() { ops.fillCircle += 1; return g; },
      strokeCircle() { return g; },
      fillEllipse() { ops.fillEllipse += 1; return g; },
      strokeEllipse() { return g; },
      fillTriangle() { ops.fillTriangle += 1; return g; },
      lineBetween() { ops.lineBetween += 1; return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { ops.strokePath += 1; return g; },
      fillPath() { ops.fillPath += 1; return g; },
      destroy() {},
    };
    return g;
  };

  const makeText = (_x: number, _y: number, initialText: string) => {
    const t = {
      text: initialText,
      visible: true,
      depth: 0,
      scrollFactorX: 1,
      scrollFactorY: 1,
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      alpha: 1,
      width: 40,
      height: 16,
      setText(next: string) { t.text = next; return t; },
      setColor() { return t; },
      setOrigin() { return t; },
      setDepth(d: number) { t.depth = d; return t; },
      setScrollFactor(x: number, y?: number) {
        t.scrollFactorX = x;
        t.scrollFactorY = y ?? x;
        return t;
      },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition(nx: number, ny: number) { t.x = nx; t.y = ny; return t; },
      setScale(sx: number, sy?: number) {
        t.scaleX = sx;
        t.scaleY = sy ?? sx;
        return t;
      },
      setAlpha(a: number) { t.alpha = a; return t; },
      setFontSize() { return t; },
      setFontFamily() { return t; },
      setStroke() { return t; },
      updateText() { return t; },
      setStyle() { return t; },
      setWordWrapWidth() { return t; },
      destroy() {},
    };
    return t;
  };

  const makeImage = (x: number, y: number, key: string) => {
    const img = {
      x,
      y,
      visible: true,
      isTinted: false,
      texture: { key },
      setTexture(k: string) { img.texture.key = k; return img; },
      setOrigin() { return img; },
      setDepth() { return img; },
      setScrollFactor() { return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setScale() { return img; },
      setDisplaySize() { return img; },
      setRotation() { return img; },
      setAlpha() { return img; },
      setTint() { img.isTinted = true; return img; },
      setTintFill() { img.isTinted = true; return img; },
      clearTint() { img.isTinted = false; return img; },
      setFlipX() { return img; },
      setBlendMode() { return img; },
      setSize() { return img; },
      setFillStyle() { return img; },
      setStrokeStyle() { return img; },
      destroy() {},
    };
    return img;
  };

  const makeContainer = () => {
    const c = {
      visible: true,
      add() { return c; },
      setDepth() { return c; },
      setScrollFactor() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition() { return c; },
      setRotation() { return c; },
      setY() { return c; },
      setAlpha() { return c; },
      setScale() { return c; },
      destroy() {},
    };
    return c;
  };

  const mainCam = {
    width,
    height,
    zoom: 1,
    scrollX: 160,
    scrollY: 240,
    setBounds() {},
    setZoom() {},
    centerOn() {},
    setScroll(x: number, y: number) {
      mainCam.scrollX = x;
      mainCam.scrollY = y;
    },
  };

  const scene = {
    cameras: { main: mainCam },
    scale: { width, height },
    textures: { exists: () => true },
    add: {
      rectangle: (x: number, y: number) => makeImage(x, y, 'rect'),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string) => makeText(x, y, txt),
      image: (x: number, y: number, k: string) => makeImage(x, y, k),
      tileSprite: (x: number, y: number, _w: number, _h: number, k: string) => makeImage(x, y, k),
      container: () => makeContainer(),
    },
  };

  return { scene, mainCam };
}

describe('New-Player UX Audit — Fix #1: Boss Framing Camera & HUD-Occlusion Directional Pointer', () => {
  it('lifts camera smoothly during N7 Paper Judge fight so north Boss clears top HUD while player stays inside [232, 460] safe band, and settles back to 0 without Boss', () => {
    const { scene, mainCam } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      bossCamLeadX: number;
      bossCamLeadY: number;
    };

    const sim = new CombatSim({
      seed: 'ux-fix1-boss-cam',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, 800, 300);
    const baseSnap = sim.getSnapshot();

    // Non-Boss render: zero camera lead
    renderer.resetTransientVfx(800, 520);
    const noBossSnap: CombatSnapshot = {
      ...baseSnap,
      player: { ...baseSnap.player, x: 800, y: 520 },
      enemies: [],
      boss: null,
    };
    for (let i = 0; i < 30; i++) {
      renderer.render(noBossSnap, 1 / 60);
    }
    expect(internal.bossCamLeadX).toBe(0);
    expect(internal.bossCamLeadY).toBe(0);

    // Paper Judge directly north at y=300 while player at y=520 with wicks active (bossHudBottomY = 192)
    const fakeWick = { id: 'w1', sect: 'ember' as const, triggerCount: 0, stacks: 0 };
    const northBossSnap: CombatSnapshot = {
      ...baseSnap,
      player: { ...baseSnap.player, x: 800, y: 520 },
      enemies: [boss],
      wicks: [fakeWick],
    };
    for (let i = 0; i < 120; i++) {
      renderer.render(northBossSnap, 1 / 60);
    }

    // Camera shifted UP cleanly (-156 <= bossCamLeadY < -100) so Paper Judge's upper body clears top HUD (192px)
    expect(internal.bossCamLeadY).toBeLessThan(-100);
    expect(internal.bossCamLeadY).toBeGreaterThanOrEqual(-156);
    const bossScreenY = boss.y - mainCam.scrollY;
    const playerScreenY = 520 - mainCam.scrollY;
    expect(bossScreenY - boss.radius * 0.55).toBeGreaterThanOrEqual(190);
    expect(playerScreenY).toBeGreaterThanOrEqual(232);
    expect(playerScreenY).toBeLessThanOrEqual(460);

    // Extreme north & east Boss offsets stay strictly clamped in [-110, 110] x [-156, 72]
    boss.x = 1500;
    boss.y = 120;
    for (let i = 0; i < 120; i++) {
      renderer.render(northBossSnap, 1 / 60);
    }
    expect(internal.bossCamLeadX).toBeLessThanOrEqual(110.01);
    expect(internal.bossCamLeadX).toBeGreaterThan(100);
    expect(internal.bossCamLeadY).toBeGreaterThanOrEqual(-156.01);
    expect(520 - mainCam.scrollY).toBeLessThanOrEqual(460.5);

    // Extreme south Boss offset stays strictly clamped at <= +72 (player stays >= 232px, clear of top HUD!)
    boss.x = 800;
    boss.y = 1100;
    for (let i = 0; i < 120; i++) {
      renderer.render(northBossSnap, 1 / 60);
    }
    expect(internal.bossCamLeadY).toBeLessThanOrEqual(72.01);
    expect(internal.bossCamLeadY).toBeGreaterThan(60);
    expect(520 - mainCam.scrollY).toBeGreaterThanOrEqual(231.5);

    // Defeating Boss smoothly decays lead back to exact 0, and resetTransientVfx resets immediately
    for (let i = 0; i < 180; i++) {
      renderer.render(noBossSnap, 1 / 60);
    }
    expect(internal.bossCamLeadX).toBe(0);
    expect(internal.bossCamLeadY).toBe(0);

    renderer.render(northBossSnap, 1 / 60);
    expect(internal.bossCamLeadY).not.toBe(0);
    renderer.setReduceScreenMotion(true);
    expect(internal.bossCamLeadX).toBe(0);
    expect(internal.bossCamLeadY).toBe(0);
    renderer.render(northBossSnap, 1 / 60);
    expect(internal.bossCamLeadX).toBe(0);
    expect(internal.bossCamLeadY).toBe(0);
    renderer.setReduceScreenMotion(false);
    renderer.render(northBossSnap, 1 / 60);
    expect(internal.bossCamLeadY).not.toBe(0);
    renderer.resetTransientVfx(800, 600);
    expect(internal.bossCamLeadX).toBe(0);
    expect(internal.bossCamLeadY).toBe(0);

    renderer.destroy();
  });

  it('displays independent zero-earcut bossPointerGraphics (depth 21) + 「灯魔」 pill (depth 21.1) when Boss is occluded by top HUD or bottom hand dock, and hides once Boss is in safe view', () => {
    const { scene } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      bossPointerGraphics: {
        ops: StubGraphicsOps;
        visible: boolean;
        depth: number;
        scrollFactorX: number;
      };
      bossPointerLabel: {
        text: string;
        visible: boolean;
        depth: number;
        scrollFactorX: number;
        x: number;
        y: number;
        alpha: number;
      };
      bossPointerVisible: boolean;
      bossPointerPosX: number;
      bossPointerPosY: number;
      bossOffscreenVisible: boolean;
      bossHudBarGraphics: { ops: StubGraphicsOps };
      hazardGraphics: { ops: StubGraphicsOps };
    };

    expect(internal.bossPointerGraphics.depth).toBe(21);
    expect(internal.bossPointerGraphics.scrollFactorX).toBe(0);
    expect(internal.bossPointerLabel.depth).toBe(21.1);
    expect(internal.bossPointerLabel.scrollFactorX).toBe(0);
    expect(internal.bossPointerLabel.text).toBe('灯魔');

    const sim = new CombatSim({
      seed: 'ux-fix1-boss-pointer',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, 800, 600);
    const fakeWick = { id: 'w1', sect: 'ember' as const, triggerCount: 0, stacks: 0 };
    const baseSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      wicks: [fakeWick],
      nightTimeRemaining: 50, // past night opening banner
      nightDurationSec: 90,
    };

    // 1) Boss right in center safe zone -> pointer stays hidden
    renderer.resetTransientVfx(800, 600);
    boss.x = 800;
    boss.y = 580;
    renderer.render({ ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] }, 1 / 60);
    expect(internal.bossPointerVisible).toBe(false);
    expect(internal.bossPointerGraphics.visible).toBe(false);
    expect(internal.bossPointerLabel.visible).toBe(false);

    // 2) Boss occluded behind the top Boss HUD bar (screenY ~ 124 < bossHudBottomY=192, even while bossOffscreenVisible=false!)
    renderer.resetTransientVfx(800, 600);
    boss.x = 800;
    boss.y = 420; // scrollY ≈ 296 on tick 1 -> sy ≈ 124 (occluded under top HUD bar, yet > 72px so old compass didn't fire!)
    renderer.render({ ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] }, 1 / 60);
    expect(internal.bossOffscreenVisible).toBe(false);
    expect(internal.bossPointerVisible).toBe(true);
    expect(internal.bossPointerGraphics.visible).toBe(true);
    expect(internal.bossPointerLabel.visible).toBe(true);
    expect(internal.bossPointerLabel.text).toBe('灯魔');
    // Strictly zero earcut on bossPointerGraphics
    expect(internal.bossPointerGraphics.ops.fillCircle).toBe(0);
    expect(internal.bossPointerGraphics.ops.fillEllipse).toBe(0);
    expect(internal.bossPointerGraphics.ops.fillRoundedRect).toBe(0);
    expect(internal.bossPointerGraphics.ops.fillPath).toBe(0);
    expect(internal.bossPointerGraphics.ops.lineBetween).toBeGreaterThanOrEqual(4);
    expect(internal.bossPointerGraphics.ops.fillTriangle).toBeGreaterThanOrEqual(2);
    // Arrow tip + diamond outer edge (18 + 3.8 = 21.8px) strictly clears bossHudBottomY (134 + 58 = 192) by >= 2px
    const bossHudBottomY = 134 + 44 + 14;
    expect(internal.bossPointerPosY - (18 + 3.8)).toBeGreaterThanOrEqual(bossHudBottomY + 2);
    // Zero pollution of bossHudBarGraphics (2-phase Paper Judge has strictly 1 threshold triangle) or hazardGraphics (0 extra triangles)
    expect(internal.bossHudBarGraphics.ops.fillTriangle).toBe(1);
    expect(internal.hazardGraphics.ops.fillTriangle).toBe(0);

    // 3) Boss occluded in bottom hand dock strip (sy > 720 - 172 = 548) -> tip strictly clears bottomSafeY (720 - 186 = 534) by >= 2px
    renderer.resetTransientVfx(800, 600);
    boss.x = 800;
    boss.y = 900; // scrollY ≈ 296 -> sy ≈ 604 (> 548, yet < 612 so old compass didn't fire!)
    renderer.render({ ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] }, 1 / 60);
    expect(internal.bossOffscreenVisible).toBe(false);
    expect(internal.bossPointerVisible).toBe(true);
    expect(internal.bossPointerPosY + (18 + 3.8)).toBeLessThanOrEqual(720 - 186 - 2);

    // 4) Strict mutual exclusion: when Boss goes far offscreen (bossOffscreenVisible === true), bossPointer hides cleanly (zero double arrows!)
    renderer.resetTransientVfx(800, 600);
    boss.x = 800;
    boss.y = 50; // way north offscreen -> triggers bossOffscreenGraphics
    renderer.render({ ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] }, 1 / 60);
    expect(internal.bossOffscreenVisible).toBe(true);
    expect(internal.bossPointerVisible).toBe(false);
    expect(internal.bossPointerGraphics.visible).toBe(false);
    expect(internal.bossPointerLabel.visible).toBe(false);

    // 5) reduceScreenMotion keeps alpha static (0.9) and returning to safe view hides pointer immediately
    renderer.resetTransientVfx(800, 600);
    boss.x = 800;
    boss.y = 420;
    renderer.setReduceScreenMotion(true);
    renderer.render({ ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] }, 1 / 60);
    expect(internal.bossPointerVisible).toBe(true);
    expect(internal.bossPointerLabel.alpha).toBeCloseTo(0.9, 5);

    boss.x = 800;
    boss.y = 600;
    renderer.resetTransientVfx(800, 600);
    renderer.render({ ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] }, 1 / 60);
    expect(internal.bossPointerVisible).toBe(false);
    expect(internal.bossPointerGraphics.visible).toBe(false);
    expect(internal.bossPointerLabel.visible).toBe(false);

    renderer.destroy();
  });

  it('guards against NaN/Infinity inputs cleanly with full recovery, and scales bossPointerLabel consistently at cam.zoom = 1.25 without HUD/hazard pollution', () => {
    const { scene, mainCam } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      renderTime: number;
      bossCamLeadX: number;
      bossCamLeadY: number;
      bossPointerVisible: boolean;
      bossPointerPosX: number;
      bossPointerPosY: number;
      bossPointerGraphics: { ops: StubGraphicsOps; visible: boolean };
      bossPointerLabel: {
        x: number;
        y: number;
        scaleX: number;
        scaleY: number;
        visible: boolean;
      };
      bossHudBarGraphics: { ops: StubGraphicsOps };
      hazardGraphics: { ops: StubGraphicsOps };
    };

    const sim = new CombatSim({
      seed: 'ux-fix1-nonfinite-zoom',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, 800, 420);
    const fakeWick = { id: 'w1', sect: 'ember' as const, triggerCount: 0, stacks: 0 };
    const baseSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      wicks: [fakeWick],
      nightTimeRemaining: 50,
      nightDurationSec: 90,
    };

    renderer.resetTransientVfx(800, 600);

    // 1) Feed NaN / Infinity deltaSec, boss coordinates & player coordinates -> zero NaN leakage!
    const badBoss = { ...boss, x: Number.NaN, y: Number.POSITIVE_INFINITY };
    renderer.render(
      { ...baseSnap, player: { ...baseSnap.player, x: Number.NaN, y: 600 }, enemies: [badBoss] },
      Number.NaN,
    );
    expect(Number.isFinite(internal.renderTime)).toBe(true);
    expect(Number.isFinite(internal.bossCamLeadX)).toBe(true);
    expect(Number.isFinite(internal.bossCamLeadY)).toBe(true);
    expect(Number.isFinite(mainCam.scrollX)).toBe(true);
    expect(Number.isFinite(mainCam.scrollY)).toBe(true);
    expect(internal.bossPointerVisible).toBe(false);

    renderer.render(
      { ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [{ ...boss, x: Number.POSITIVE_INFINITY }] },
      Number.POSITIVE_INFINITY,
    );
    expect(Number.isFinite(internal.renderTime)).toBe(true);
    expect(Number.isFinite(mainCam.scrollX)).toBe(true);
    expect(Number.isFinite(mainCam.scrollY)).toBe(true);
    expect(internal.bossPointerVisible).toBe(false);

    // Next valid frame recovers camera lead & pointer cleanly!
    boss.x = 800;
    boss.y = 420;
    renderer.render(
      { ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] },
      1 / 60,
    );
    expect(internal.bossCamLeadY).toBeLessThan(0);
    expect(internal.bossPointerVisible).toBe(true);

    // 2) cam.zoom = 1.25: bossPointerLabel applies invZoom scale (0.8) & matches scrollFactor(0) projection
    renderer.resetTransientVfx(800, 600);
    renderer.setReduceScreenMotion(true); // zero entrance micro-shake for exact pixel projection verification
    mainCam.zoom = 1.25;
    boss.x = 800;
    boss.y = 450; // at zoom 1.25: sy = (450 - 296 - 360) * 1.25 + 360 = 102.5 (< bossHudBottomY=192, > 72 -> bossPointer active, bossOffscreen hidden!)
    renderer.render(
      { ...baseSnap, player: { ...baseSnap.player, x: 800, y: 600 }, enemies: [boss] },
      1 / 60,
    );
    expect(internal.bossPointerVisible).toBe(true);
    expect(internal.bossPointerLabel.visible).toBe(true);
    expect(internal.bossPointerLabel.scaleX).toBeCloseTo(1 / 1.25, 5);
    expect(internal.bossPointerLabel.scaleY).toBeCloseTo(1 / 1.25, 5);
    const invZoom = 1 / 1.25;
    const expectedDrawX = (internal.bossPointerPosX - 640) * invZoom + 640;
    const expectedDrawY = (internal.bossPointerPosY + 22 - 360) * invZoom + 360;
    expect(internal.bossPointerLabel.x).toBeCloseTo(expectedDrawX, 4);
    expect(internal.bossPointerLabel.y).toBeCloseTo(expectedDrawY, 4);
    // Strict zero pollution of bossHudBarGraphics (1 triangle for 2-phase Paper Judge) and hazardGraphics (=== 0)
    expect(internal.bossHudBarGraphics.ops.fillTriangle).toBe(1);
    expect(internal.hazardGraphics.ops.fillTriangle).toBe(0);

    renderer.destroy();
  });
});

describe('New-Player UX Audit — Fix #2: In-Combat [Tab] Pause Pill Wick & Boss HUD Clearance', () => {
  it('injects dynamic CSS variable var(--iw-pause-pill-top, 14px) and smooth top transition on .iw-build-pause-pill', () => {
    const headChildren: Array<{ id: string; textContent: string }> = [];
    const fakeDoc = {
      getElementById: (id: string) => headChildren.find((n) => n.id === id) ?? null,
      createElement: () => ({ id: '', textContent: '' }),
      head: {
        appendChild: (node: { id: string; textContent: string }) => {
          headChildren.push(node);
          return node;
        },
      },
    };
    injectOnboardingStyles(fakeDoc as unknown as Document);
    const styleEl = headChildren.find((n) => n.id === ONBOARDING_STYLE_ELEMENT_ID);
    expect(styleEl).toBeDefined();
    expect(styleEl!.textContent).toMatch(
      /\.iw-build-pause-pill\s*\{[^}]*top:\s*var\(--iw-pause-pill-top,\s*14px\);[^}]*transition:\s*top\s+140ms\s+ease;/,
    );
  });

  it('computes exact non-overlapping pause-pill top offsets across all wick, Boss HUD, hidden-bar, and non-finite fallback cases', () => {
    // 1) Night 1 hidden top wick bar -> null (removes CSS var, falls back cleanly to 14px)
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: true,
        wickBottomGameY: 96,
        hasActiveBoss: false,
        hasWicks: false,
      }),
    ).toBeNull();
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: true,
        wickBottomGameY: null,
        hasActiveBoss: true,
        hasWicks: true,
      }),
    ).toBeNull();

    // 2) Night 2 visible 0-wick empty rack (wickBottom = 96 -> 104px)
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: false,
        wickBottomGameY: 96,
        hasActiveBoss: false,
        hasWicks: false,
      }),
    ).toBe(104);

    // 3) Night 3+ visible wick rack + sect strip (wickBottom = 129 -> 137px)
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: false,
        wickBottomGameY: 129,
        hasActiveBoss: false,
        hasWicks: true,
      }),
    ).toBe(137);

    // 4) Boss fight with live Boss HP bar (wickBottom = 129 -> 129 + 8 + 44 + 8 = 189px)
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: false,
        wickBottomGameY: 129,
        hasActiveBoss: true,
        hasWicks: true,
      }),
    ).toBe(189);
    // Boss fight with 0 wicks (wickBottom = 96 -> 156px)
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: false,
        wickBottomGameY: 96,
        hasActiveBoss: true,
        hasWicks: false,
      }),
    ).toBe(156);
    // Boss fight with compact wick rack (wickBottom = 70 -> Boss HP bar clamps to >= 104..148px -> 156px clears it!)
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: false,
        wickBottomGameY: 70,
        hasActiveBoss: true,
        hasWicks: false,
      }),
    ).toBe(156);

    // 5) First-frame missing / non-finite / non-positive wickBottomGameY -> safe non-overlapping fallback (never flashes 14px!)
    for (const badY of [null, 0, -20, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        computeBuildPausePillTopPx({
          wickBarHidden: false,
          wickBottomGameY: badY,
          hasActiveBoss: true,
          hasWicks: true,
        }),
      ).toBe(190);
      expect(
        computeBuildPausePillTopPx({
          wickBarHidden: false,
          wickBottomGameY: badY,
          hasActiveBoss: false,
          hasWicks: true,
        }),
      ).toBe(140);
      expect(
        computeBuildPausePillTopPx({
          wickBarHidden: false,
          wickBottomGameY: badY,
          hasActiveBoss: false,
          hasWicks: false,
        }),
      ).toBe(108);
    }

    // 6) Degenerate extreme DOMRect bottom value clamped safely inside viewport
    expect(
      computeBuildPausePillTopPx({
        wickBarHidden: false,
        wickBottomGameY: 9999,
        hasActiveBoss: false,
        hasWicks: false,
      }),
    ).toBeLessThanOrEqual(480);
  });

  it('schedules wick measurement in planOverlayRectMeasurements when buildDrawerOpen=true even with 0 wicks, while obeying hidden-bar & read-before-write guards', () => {
    // 1) Night 2 (0 wicks, no Boss, visible empty wick rack) + [Tab] buildDrawerOpen=true -> measures canvas & wick!
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: false,
        hasActiveBoss: false,
        hasWicks: false,
        buildDrawerOpen: true,
        wickBarHidden: false,
        viewportRectsDirty: false,
        dockRectDirty: false,
        wickRectDirty: true,
        hasCachedCanvasRect: false,
        hasCachedDockRect: false,
        hasCachedWickRect: false,
        dockRevealSettleTimer: 0,
      }),
    ).toEqual({
      syncViewport: false,
      measureCanvas: true,
      measureDock: false,
      clearCachedDock: false,
      measureWick: true,
    });

    // 2) Night 1 hidden wick bar (wickBarHidden=true) + buildDrawerOpen=true -> skips measuring hidden rack
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: false,
        hasActiveBoss: false,
        hasWicks: false,
        buildDrawerOpen: true,
        wickBarHidden: true,
        viewportRectsDirty: false,
        dockRectDirty: false,
        wickRectDirty: true,
        hasCachedCanvasRect: true,
        hasCachedDockRect: false,
        hasCachedWickRect: false,
        dockRevealSettleTimer: 0,
      }),
    ).toEqual({
      syncViewport: false,
      measureCanvas: false,
      measureDock: false,
      clearCachedDock: false,
      measureWick: false,
    });

    // 3) Read-before-write guard still defers measureWick when viewportRectsDirty=true even with buildDrawerOpen=true
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: true,
        hasActiveBoss: false,
        hasWicks: false,
        buildDrawerOpen: true,
        wickBarHidden: false,
        viewportRectsDirty: true,
        dockRectDirty: true,
        wickRectDirty: true,
        hasCachedCanvasRect: false,
        hasCachedDockRect: false,
        hasCachedWickRect: false,
        dockRevealSettleTimer: 0,
      }),
    ).toEqual({
      syncViewport: true,
      measureCanvas: false,
      measureDock: false,
      clearCachedDock: false,
      measureWick: false,
    });
  });
});
