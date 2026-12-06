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
import { formatNightBannerCopy } from '../src/render/nightBannerCopy';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  computeBuildPausePillTopPx,
  EMPTY_DASH_FEEDBACK_COOLDOWN_SEC,
  hasHandDockThreat,
  planOverlayRectMeasurements,
  shouldTriggerEmptyDashFeedback,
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
    const roundedRects: Array<{ x: number; y: number; w: number; h: number; r: number }> = [];
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const g = {
      ops,
      roundedRects,
      lines,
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
        roundedRects.length = 0;
        lines.length = 0;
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
      fillRoundedRect(x = 0, y = 0, w = 0, h = 0, r = 0) {
        ops.fillRoundedRect += 1;
        roundedRects.push({ x, y, w, h, r });
        return g;
      },
      strokeRoundedRect() { return g; },
      fillCircle() { ops.fillCircle += 1; return g; },
      strokeCircle() { return g; },
      fillEllipse() { ops.fillEllipse += 1; return g; },
      strokeEllipse() { return g; },
      fillTriangle() { ops.fillTriangle += 1; return g; },
      strokeTriangle() { return g; },
      lineBetween(x1 = 0, y1 = 0, x2 = 0, y2 = 0) {
        ops.lineBetween += 1;
        lines.push({ x1, y1, x2, y2 });
        return g;
      },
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

  const makeText = (
    _x: number,
    _y: number,
    initialText: string,
    style?: Record<string, unknown>,
  ) => {
    const t = {
      text: initialText,
      style: style ?? {},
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
      color: '',
      strokeColor: '',
      strokeThickness: 0,
      setTextCount: 0,
      setText(next: string) {
        t.text = next;
        t.setTextCount += 1;
        return t;
      },
      setColor(c: string) { t.color = c; return t; },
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
      setStroke(c: string, thickness: number) {
        t.strokeColor = c;
        t.strokeThickness = thickness;
        return t;
      },
      updateText() { return t; },
      setStyle(nextStyle?: Record<string, unknown>) {
        if (nextStyle) {
          if (typeof nextStyle.color === 'string') t.color = nextStyle.color;
          if (typeof nextStyle.stroke === 'string') t.strokeColor = nextStyle.stroke;
          if (typeof nextStyle.strokeThickness === 'number') {
            t.strokeThickness = nextStyle.strokeThickness;
          }
        }
        return t;
      },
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
      text: (x: number, y: number, txt: string, style?: Record<string, unknown>) =>
        makeText(x, y, txt, style),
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

describe('New-Player UX Audit — Fix #3: Milestone Night Banners, Depth Elevation & High-Contrast Arena Callouts', () => {
  it('upgrades N5/N8/N9/N10/N11/N12/N13/N16/N18 banner copy with pure Chinese mechanism hints while preserving N1/2/3/7/14/20 verbatim', () => {
    // 1) All 20 nights strictly pure Chinese (zero ASCII letters)
    for (let night = 1; night <= 20; night++) {
      const copy = formatNightBannerCopy(night);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.subtitle.length).toBeGreaterThan(0);
      expect(/[a-zA-Z]/.test(copy.title)).toBe(false);
      expect(/[a-zA-Z]/.test(copy.subtitle)).toBe(false);
    }

    // 2) Preserved nights 1 / 2 / 3 / 7 / 14 / 20 exact title & subtitle
    expect(formatNightBannerCopy(1)).toEqual({
      title: '初夜 · 引灯试锋',
      subtitle: '暖金引灯阵亮起时，站圈或近距出成牌可瞬点清场并获墨滴',
      isBoss: false,
      isNight1: true,
    });
    expect(formatNightBannerCopy(2)).toEqual({
      title: '第二夜 · 纸鸢巡空',
      subtitle: '过夜生命已回满 · 远程纸鸢与鸦阵渐至，巧用成牌范围清场',
      isBoss: false,
      isNight1: false,
    });
    expect(formatNightBannerCopy(3)).toEqual({
      title: '第三夜 · 幽灯压境',
      subtitle: '过夜生命已回满 · 提防爆燃灯鬼，凑齐门派共鸣稳步推进',
      isBoss: false,
      isNight1: false,
    });
    expect(formatNightBannerCopy(7)).toEqual({
      title: '第七夜 · 纸面判官',
      subtitle: '留心墨笔直斩与定罪红环，借走位破局',
      isBoss: true,
      isNight1: false,
    });
    expect(formatNightBannerCopy(14)).toEqual({
      title: '第十四夜 · 千灯阁',
      subtitle: '规避四象灯阵与燃灯灼域，稳守阵脚',
      isBoss: true,
      isNight1: false,
    });
    expect(formatNightBannerCopy(20)).toEqual({
      title: '第二十夜 · 墨海之主',
      subtitle: '三段墨潮合围庭院，破晓终战将启',
      isBoss: true,
      isNight1: false,
    });

    // 3) Milestone Ink Wellspring nights (5, 9, 12, 16, 18) — strictly accurate (no false heal claim!)
    const n5 = formatNightBannerCopy(5);
    expect(n5.title).toBe('第五夜 · 聚墨阵眼');
    expect(n5.subtitle).toBe('中段松烟阵眼将启 · 入圈或近距出成牌点亮，爆墨清场补墨抽牌');
    expect(n5.subtitle).not.toContain('回血');
    for (const wellNight of [9, 12, 16, 18]) {
      const c = formatNightBannerCopy(wellNight);
      expect(c.title).toContain('聚墨阵眼');
      expect(c.subtitle).toContain('聚墨阵眼');
      expect(c.subtitle).toContain('出成牌点亮');
    }

    // 4) Milestone Dual Talisman Lantern & midgame counterplay nights (8, 10, 11, 13)
    const n8 = formatNightBannerCopy(8);
    expect(n8.title).toBe('第八夜 · 双灯破劫');
    expect(n8.subtitle).toContain('成牌破「反」精英');
    expect(n8.subtitle).toContain('斩灯鬼借火');
    expect(n8.subtitle).toContain('二选一');
    for (const dualNight of [10, 11, 13]) {
      const c = formatNightBannerCopy(dualNight);
      expect(c.title).toContain('双灯破劫');
      expect(c.subtitle).toContain('破军灯与清街灯二选一');
      expect(c.subtitle).toContain('破盾破反');
    }
  });

  it('elevates all 6 arena callout labels & dual-lantern offscreen arrows above floating numbers (18 < depth < 24), applies ink-pill backdrop styling, and adapts night banner width safely', () => {
    const { scene } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      night1LanternLabel: { depth: number; style: Record<string, unknown> };
      inkWellspringLabel: { depth: number; style: Record<string, unknown> };
      dualLanternOffscreenGraphics: { depth: number };
      dualLanternBreakerLabel: { depth: number; style: Record<string, unknown> };
      dualLanternClearerLabel: { depth: number; style: Record<string, unknown> };
      bossExposeLabel: { depth: number; style: Record<string, unknown> };
      bossSealZoneLabel: { depth: number; style: Record<string, unknown> };
      nightBannerTitle: { width: number | undefined; setTextCount: number };
      nightBannerSubtitle: { width: number | undefined; setTextCount: number };
      nightBannerBg: {
        roundedRects: Array<{ x: number; y: number; w: number; h: number; r: number }>;
      };
      bossHudBarGraphics: { ops: StubGraphicsOps };
      hazardGraphics: { ops: StubGraphicsOps };
    };

    // 1) Depth hierarchy: strictly above floating damage numbers (18) and below vignette (24)
    expect(internal.dualLanternOffscreenGraphics.depth).toBe(20.1);
    expect(internal.night1LanternLabel.depth).toBe(20.2);
    expect(internal.inkWellspringLabel.depth).toBe(20.2);
    expect(internal.dualLanternBreakerLabel.depth).toBe(20.3);
    expect(internal.dualLanternClearerLabel.depth).toBe(20.3);
    expect(internal.bossExposeLabel.depth).toBe(20.4);
    expect(internal.bossSealZoneLabel.depth).toBe(20.4);
    for (const d of [
      internal.dualLanternOffscreenGraphics.depth,
      internal.night1LanternLabel.depth,
      internal.inkWellspringLabel.depth,
      internal.dualLanternBreakerLabel.depth,
      internal.dualLanternClearerLabel.depth,
      internal.bossExposeLabel.depth,
      internal.bossSealZoneLabel.depth,
    ]) {
      expect(d).toBeGreaterThan(18);
      expect(d).toBeLessThan(24);
    }

    // 2) Unified high-contrast ink-paper pill backdrop on all 6 Text labels
    for (const label of [
      internal.night1LanternLabel,
      internal.inkWellspringLabel,
      internal.dualLanternBreakerLabel,
      internal.dualLanternClearerLabel,
      internal.bossExposeLabel,
      internal.bossSealZoneLabel,
    ]) {
      expect(label.style.backgroundColor).toBe('rgba(26, 23, 20, 0.84)');
      expect(label.style.padding).toEqual({ left: 8, right: 8, top: 3, bottom: 3 });
      expect(label.style.strokeThickness).toBe(2);
    }

    // 3) Adaptive night banner width: wide text expands cleanly within [minW=460, maxW=845],
    //    ultra-wide clamps at maxW=845, and headless mock width=0/NaN/undefined falls back to minW=460
    const sim = new CombatSim({ seed: 'ux-fix3-banner', night: 5, startingWeapons: [] });
    const baseSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      nightDurationSec: 60,
      nightTimeRemaining: 59, // elapsed = 1.0s (peak alpha)
    };

    // Normal wide subtitle (500px -> 500 + 56 = 556px)
    internal.nightBannerTitle.width = 180;
    internal.nightBannerSubtitle.width = 500;
    renderer.render({ ...baseSnap, night: 8 }, 1 / 60);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(556);
    const uploadsAfterN8 = internal.nightBannerSubtitle.setTextCount;

    // Same-night async webfont width growth (500 -> 620) redraws background WITHOUT re-uploading text!
    internal.nightBannerSubtitle.width = 620;
    renderer.render({ ...baseSnap, night: 8, nightTimeRemaining: 58.9 }, 1 / 60);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(676);
    expect(internal.nightBannerSubtitle.setTextCount).toBe(uploadsAfterN8);

    // Ultra-wide subtitle (1000px -> clamped at maxW = round(1280 * 0.66) = 845)
    internal.nightBannerSubtitle.width = 1000;
    renderer.render({ ...baseSnap, night: 10 }, 1 / 60);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(845);

    // Mock width = 0 -> finite fallback minW = 460
    internal.nightBannerTitle.width = 0;
    internal.nightBannerSubtitle.width = 0;
    renderer.render({ ...baseSnap, night: 5 }, 1 / 60);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(460);

    // Mock width = undefined -> finite fallback minW = 460
    internal.nightBannerTitle.width = undefined;
    internal.nightBannerSubtitle.width = undefined;
    renderer.render({ ...baseSnap, night: 11 }, 1 / 60);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(460);

    // Mock width = NaN -> finite fallback minW = 460
    internal.nightBannerTitle.width = Number.NaN;
    internal.nightBannerSubtitle.width = Number.NaN;
    renderer.render({ ...baseSnap, night: 9 }, 1 / 60);
    expect(Number.isFinite(internal.nightBannerBg.roundedRects[0]?.w)).toBe(true);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(460);

    // Degenerate scale.width = 0 / NaN falls back cleanly to 1280 -> minW = 460
    scene.scale.width = 0;
    renderer.render({ ...baseSnap, night: 12 }, 1 / 60);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(460);
    scene.scale.width = Number.NaN;
    renderer.render({ ...baseSnap, night: 13 }, 1 / 60);
    expect(Number.isFinite(internal.nightBannerBg.roundedRects[0]?.w)).toBe(true);
    expect(internal.nightBannerBg.roundedRects[0]?.w).toBe(460);
    scene.scale.width = 1280;

    // Zero triangle guardrail pollution
    expect(internal.bossHudBarGraphics.ops.fillTriangle).toBe(0);
    expect(internal.hazardGraphics.ops.fillTriangle).toBe(0);

    renderer.destroy();
  });

  it('renders high-clarity Wellspring & Dual Lantern callout copy and clamps wide ink-pill labels safely inside the viewport', () => {
    const { scene, mainCam } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      night1LanternLabel: { text: string; visible: boolean; x: number; y: number; width: number };
      inkWellspringLabel: { text: string; visible: boolean; x: number; y: number; width: number };
      dualLanternBreakerLabel: { text: string; visible: boolean; x: number; y: number; width: number };
      dualLanternClearerLabel: { text: string; visible: boolean; x: number; y: number; width: number };
    };

    const sim = new CombatSim({ seed: 'ux-fix3-callouts', night: 8, startingWeapons: [] });
    const baseSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      player: { ...sim.getSnapshot().player, x: 800, y: 600 },
      nightDurationSec: 60,
      nightTimeRemaining: 40,
    };
    renderer.resetTransientVfx(800, 600);

    // 1) Ink Wellspring: all 3 states preserve legacy substrings + include 「爆墨清场」, and wide pill clamps cleanly
    internal.inkWellspringLabel.width = 440; // halfPad = ceil(220 + 14) = 234
    const wellBase = {
      x: 180, // very near viewport left edge
      y: 600,
      radius: 76,
      timeRemaining: 10,
      maxDuration: 15,
      chargeSec: 0.5,
      chargeRequired: 1.0,
      playerInside: false,
      bonusInkDrops: 12,
      litCount: 0,
    };

    // Far state near left edge -> clamped >= scrollX + 234
    renderer.render({ ...baseSnap, night: 5, inkWellspring: wellBase }, 1 / 60);
    expect(internal.inkWellspringLabel.visible).toBe(true);
    expect(internal.inkWellspringLabel.text).toContain('聚墨阵眼 · 靠近入阵或圈边出成牌');
    expect(internal.inkWellspringLabel.text).toContain('爆墨清场');
    expect(internal.inkWellspringLabel.x).toBeGreaterThanOrEqual(mainCam.scrollX + 234);

    // In-cast-range state
    renderer.render(
      { ...baseSnap, night: 5, inkWellspring: { ...wellBase, x: 860, y: 600 } },
      1 / 60,
    );
    expect(internal.inkWellspringLabel.text).toContain('聚墨阵眼 · 圈边出成牌瞬点');
    expect(internal.inkWellspringLabel.text).toContain('爆墨清场');

    // Charging state
    renderer.render(
      { ...baseSnap, night: 5, inkWellspring: { ...wellBase, x: 800, y: 600, playerInside: true } },
      1 / 60,
    );
    expect(internal.inkWellspringLabel.text).toContain('聚墨阵眼 · 充能中');
    expect(internal.inkWellspringLabel.text).toContain('爆墨清场');

    // Extreme ultra-wide pill (> viewport width) falls back to viewport horizontal center
    internal.inkWellspringLabel.width = 2000;
    renderer.render(
      { ...baseSnap, night: 5, inkWellspring: { ...wellBase, x: 200, y: 600 } },
      1 / 60,
    );
    expect(internal.inkWellspringLabel.x).toBeCloseTo(mainCam.scrollX + mainCam.width * 0.5, 4);

    // 2) Night 1 Guiding Lantern wide pill clamps cleanly near right edge and centers on ultra-wide
    internal.night1LanternLabel.width = 440;
    const n1Base = {
      index: 1,
      x: mainCam.scrollX + mainCam.width - 20,
      y: 600,
      radius: 72,
      timeRemaining: 10,
      maxDuration: 15,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
      litCount: 0,
    };
    renderer.render({ ...baseSnap, night: 1, inkWellspring: null, night1Lantern: n1Base }, 1 / 60);
    expect(internal.night1LanternLabel.visible).toBe(true);
    expect(internal.night1LanternLabel.x).toBeLessThanOrEqual(
      mainCam.scrollX + mainCam.width - 234,
    );

    internal.night1LanternLabel.width = 2000;
    renderer.render({ ...baseSnap, night: 1, inkWellspring: null, night1Lantern: n1Base }, 1 / 60);
    expect(internal.night1LanternLabel.x).toBeCloseTo(mainCam.scrollX + mainCam.width * 0.5, 4);

    // 3) Midgame Dual Lanterns: onscreen copy + offscreen exact copy + wide-pill clamping inside [112, 720-186]
    internal.dualLanternBreakerLabel.width = 460; // halfPadOn = max(122, 230+14) = 244
    internal.dualLanternClearerLabel.width = 460;
    const breakerNode = {
      kind: 'breaker' as const,
      x: mainCam.scrollX + 30, // right at left edge of screen
      y: 580,
      radius: 62,
      timeRemaining: 12,
      maxDuration: 16,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
    };
    const clearerNode = {
      kind: 'clearer' as const,
      x: mainCam.scrollX + mainCam.width - 30, // right at right edge of screen
      y: 580,
      radius: 62,
      timeRemaining: 12,
      maxDuration: 16,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
    };
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        inkWellspring: null,
        midgameDualLanterns: {
          active: [breakerNode, clearerNode],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.visible).toBe(true);
    expect(internal.dualLanternBreakerLabel.text).toContain('「破军灯 · 破盾破反」');
    expect(internal.dualLanternBreakerLabel.text).toContain('二选一·');
    expect(internal.dualLanternBreakerLabel.text).toContain('入圈/冲刺/成牌');
    expect(internal.dualLanternBreakerLabel.x).toBeGreaterThanOrEqual(244);
    expect(internal.dualLanternBreakerLabel.y).toBeGreaterThanOrEqual(112);
    expect(internal.dualLanternBreakerLabel.y).toBeLessThanOrEqual(720 - 186);

    expect(internal.dualLanternClearerLabel.visible).toBe(true);
    expect(internal.dualLanternClearerLabel.text).toContain('「清街灯 · 清弹回闪」');
    expect(internal.dualLanternClearerLabel.text).toContain('二选一·');
    expect(internal.dualLanternClearerLabel.text).toContain('入圈/冲刺');
    expect(internal.dualLanternClearerLabel.x).toBeLessThanOrEqual(1280 - 244);
    expect(internal.dualLanternClearerLabel.y).toBeGreaterThanOrEqual(112);
    expect(internal.dualLanternClearerLabel.y).toBeLessThanOrEqual(720 - 186);

    // Breaker near player (within cast range) shows 成牌/冲刺瞬启
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        midgameDualLanterns: {
          active: [{ ...breakerNode, x: 850, y: 600 }, clearerNode],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.text).toBe('「破军灯 · 破盾破反」二选一·成牌/冲刺瞬启');

    // Offscreen dual lanterns keep exact '破军灯' / '清街灯'
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        midgameDualLanterns: {
          active: [
            { ...breakerNode, x: -400, y: 50 },
            { ...clearerNode, x: 2400, y: 1200 },
          ],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.text).toBe('破军灯');
    expect(internal.dualLanternClearerLabel.text).toBe('清街灯');

    // Ultra-wide onscreen dual lantern falls back cleanly to viewport center (640)
    internal.dualLanternBreakerLabel.width = 1600;
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        midgameDualLanterns: {
          active: [breakerNode],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.x).toBeCloseTo(640, 4);

    renderer.destroy();
  });

  it('aligns centered-zoom view bounds and inverse-zoom scrollFactor(0) projection across all 4 callouts at cam.zoom = 1.25', () => {
    const { scene, mainCam } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      night1LanternLabel: { visible: boolean; x: number; y: number; width: number };
      inkWellspringLabel: { visible: boolean; x: number; y: number; width: number };
      dualLanternOffscreenGraphics: {
        lines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
      };
      dualLanternBreakerLabel: {
        visible: boolean;
        x: number;
        y: number;
        scaleX: number;
        scaleY: number;
        width: number;
      };
      dualLanternClearerLabel: {
        visible: boolean;
        x: number;
        y: number;
        scaleX: number;
        scaleY: number;
        width: number;
      };
    };

    const sim = new CombatSim({ seed: 'ux-fix3-zoom125', night: 8, startingWeapons: [] });
    const baseSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      player: { ...sim.getSnapshot().player, x: 800, y: 600 },
      nightDurationSec: 60,
      nightTimeRemaining: 40,
    };
    renderer.resetTransientVfx(800, 600);
    renderer.setReduceScreenMotion(true);
    mainCam.zoom = 1.25;
    const invZoom = 1 / 1.25; // 0.8

    // 1) World-space Ink Wellspring at cam.zoom = 1.25: centered-zoom viewLeft/viewRight & ultra-wide center fallback
    internal.inkWellspringLabel.width = 440; // halfPadWorld = max(152*0.8=121.6, 220+14*0.8=231.2) = 231.2
    const wellZoom = {
      x: 310, // inside centered zoomed view (viewLeft ~ 288) near left edge
      y: 600,
      radius: 76,
      timeRemaining: 10,
      maxDuration: 15,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
      bonusInkDrops: 12,
      litCount: 0,
    };
    renderer.render({ ...baseSnap, night: 5, inkWellspring: wellZoom }, 1 / 60);
    const liveViewLeftW = mainCam.scrollX + mainCam.width * 0.5 * (1 - invZoom);
    const liveViewRightW = liveViewLeftW + mainCam.width * invZoom;
    expect(internal.inkWellspringLabel.visible).toBe(true);
    // Clamped inside centered zoomed viewport with full 220 + 11.2 world half-pad (14 screen px margin!)
    expect(internal.inkWellspringLabel.x).toBeGreaterThanOrEqual(liveViewLeftW + 231.2 - 0.01);
    expect(internal.inkWellspringLabel.x).toBeLessThanOrEqual(liveViewRightW - 231.2 + 0.01);

    // Ultra-wide pill falls back to exact centered zoomed midpoint (viewLeft + viewRight) * 0.5
    internal.inkWellspringLabel.width = 2000;
    renderer.render({ ...baseSnap, night: 5, inkWellspring: wellZoom }, 1 / 60);
    const liveMidW =
      mainCam.scrollX + mainCam.width * 0.5 * (1 - invZoom) + mainCam.width * invZoom * 0.5;
    expect(internal.inkWellspringLabel.x).toBeCloseTo(liveMidW, 4);

    // 2) World-space Night 1 Guiding Lantern at cam.zoom = 1.25 near right edge & ultra-wide fallback
    internal.night1LanternLabel.width = 440;
    const n1Zoom = {
      index: 1,
      x: 1290, // inside centered zoomed view near right edge (viewRight ~ 1312)
      y: 600,
      radius: 72,
      timeRemaining: 10,
      maxDuration: 15,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
      litCount: 0,
    };
    renderer.render({ ...baseSnap, night: 1, inkWellspring: null, night1Lantern: n1Zoom }, 1 / 60);
    const liveViewLeftN1 = mainCam.scrollX + mainCam.width * 0.5 * (1 - invZoom);
    const liveViewRightN1 = liveViewLeftN1 + mainCam.width * invZoom;
    expect(internal.night1LanternLabel.visible).toBe(true);
    expect(internal.night1LanternLabel.x).toBeLessThanOrEqual(liveViewRightN1 - 231.2 + 0.01);

    internal.night1LanternLabel.width = 2000;
    renderer.render({ ...baseSnap, night: 1, inkWellspring: null, night1Lantern: n1Zoom }, 1 / 60);
    const liveMidN1 =
      mainCam.scrollX + mainCam.width * 0.5 * (1 - invZoom) + mainCam.width * invZoom * 0.5;
    expect(internal.night1LanternLabel.x).toBeCloseTo(liveMidN1, 4);

    // 3) Screen-space scrollFactor(0) Dual Lanterns onscreen at cam.zoom = 1.25:
    //    setScale(0.8) & inverse-projected screen coordinates keep true rendered screen x in [244, 1036]
    internal.dualLanternBreakerLabel.width = 460;
    internal.dualLanternClearerLabel.width = 460;
    const zoomBreakerOn = {
      kind: 'breaker' as const,
      x: liveViewLeftN1 + 20, // near zoomed left edge
      y: 600,
      radius: 62,
      timeRemaining: 12,
      maxDuration: 16,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
    };
    const zoomClearerOn = {
      kind: 'clearer' as const,
      x: liveViewRightN1 - 20, // near zoomed right edge
      y: 600,
      radius: 62,
      timeRemaining: 12,
      maxDuration: 16,
      chargeSec: 0,
      chargeRequired: 1.0,
      playerInside: false,
    };
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        inkWellspring: null,
        midgameDualLanterns: {
          active: [zoomBreakerOn, zoomClearerOn],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.visible).toBe(true);
    expect(internal.dualLanternBreakerLabel.scaleX).toBeCloseTo(invZoom, 5);
    expect(internal.dualLanternBreakerLabel.scaleY).toBeCloseTo(invZoom, 5);
    // Recover rendered screen X after Phaser applies zoom=1.25 around (640, 360)
    const renderedBreakerX = (internal.dualLanternBreakerLabel.x - 640) * 1.25 + 640;
    const renderedClearerX = (internal.dualLanternClearerLabel.x - 640) * 1.25 + 640;
    expect(renderedBreakerX).toBeGreaterThanOrEqual(244 - 0.1);
    expect(renderedClearerX).toBeLessThanOrEqual(1280 - 244 + 0.1);
    expect(internal.dualLanternClearerLabel.scaleX).toBeCloseTo(invZoom, 5);

    // 4) Offscreen Dual Lanterns at cam.zoom = 1.25: both arrow graphics & label are inverse-projected around (640, 360)
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        midgameDualLanterns: {
          active: [
            { ...zoomBreakerOn, x: -400, y: 100 },
            { ...zoomClearerOn, x: 2400, y: 1100 },
          ],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.scaleX).toBeCloseTo(invZoom, 5);
    expect(internal.dualLanternClearerLabel.scaleX).toBeCloseTo(invZoom, 5);
    const renderedOffBreakerX = (internal.dualLanternBreakerLabel.x - 640) * 1.25 + 640;
    const renderedOffBreakerY = (internal.dualLanternBreakerLabel.y - 360) * 1.25 + 360;
    const renderedOffClearerX = (internal.dualLanternClearerLabel.x - 640) * 1.25 + 640;
    const renderedOffClearerY = (internal.dualLanternClearerLabel.y - 360) * 1.25 + 360;
    expect(renderedOffBreakerX).toBeGreaterThanOrEqual(82);
    expect(renderedOffBreakerY).toBeGreaterThanOrEqual(112);
    expect(renderedOffClearerX).toBeLessThanOrEqual(1280 - 82);
    expect(renderedOffClearerY).toBeLessThanOrEqual(720 - 186);

    // Offscreen chevron tips also re-project strictly inside the HUD-safe viewport!
    expect(internal.dualLanternOffscreenGraphics.lines.length).toBeGreaterThanOrEqual(8);
    for (const seg of internal.dualLanternOffscreenGraphics.lines) {
      const tipScreenX = (seg.x1 - 640) * 1.25 + 640;
      const tipScreenY = (seg.y1 - 360) * 1.25 + 360;
      expect(tipScreenX).toBeGreaterThanOrEqual(60);
      expect(tipScreenX).toBeLessThanOrEqual(1220);
      expect(tipScreenY).toBeGreaterThanOrEqual(90);
      expect(tipScreenY).toBeLessThanOrEqual(560);
    }

    // Ultra-wide onscreen dual lantern at zoom = 1.25 falls back cleanly to exact center (640)
    internal.dualLanternBreakerLabel.width = 1600;
    renderer.render(
      {
        ...baseSnap,
        night: 8,
        night1Lantern: null,
        midgameDualLanterns: {
          active: [zoomBreakerOn],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      },
      1 / 60,
    );
    expect(internal.dualLanternBreakerLabel.x).toBeCloseTo(640, 4);

    renderer.destroy();
  });
});

describe('New-Player UX Audit — Fix #4: N14 Pillars Hand-Dock Threat & Empty-Dash Audio/Visual Feedback', () => {
  it('detects N14 Thousand Lantern Pavilion pillars in hasHandDockThreat() with unlit r=34, lit/charging r=40, non-overlap false, and non-finite guard', () => {
    const sim = new CombatSim({ seed: 'ux-fix4-pillars', night: 14, startingWeapons: [] });
    const cleanBase: CombatSnapshot = {
      ...sim.getSnapshot(),
      enemies: [],
      projectiles: [],
      night1Lantern: null,
      inkWellspring: null,
      midgameDualLanterns: null,
    };
    const makeBossSnap = (
      pillars: Array<{ x: number; y: number; lit: boolean; chargeProgress: number }>,
    ): CombatSnapshot => ({
      ...cleanBase,
      boss: {
        bossId: 'thousand_lantern_pavilion',
        enemyId: 99,
        nameZh: '千灯阁',
        hp: 4000,
        maxHp: 4000,
        phase: 1,
        maxPhases: 2,
        phaseTransitionTimer: 0,
        attackKind: 'none',
        attackTelegraphProgress: 0,
        aimLines: [],
        zones: [],
        pillars,
      },
    });

    // Dock world AABB: x in [500, 1100], y in [800, 960]
    const L = 500;
    const R = 1100;
    const T = 800;
    const B = 960;

    // 1) Unlit pillar (r=34): touching at y = 800 - 34 = 766 -> true; 1px outside at y = 765 -> false
    expect(
      hasHandDockThreat(
        makeBossSnap([{ x: 800, y: 766, lit: false, chargeProgress: 0 }]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(true);
    expect(
      hasHandDockThreat(
        makeBossSnap([{ x: 800, y: 765, lit: false, chargeProgress: 0 }]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(false);

    // 2) Lit pillar (r=40): touching at y = 800 - 38 = 762 -> true; outside at y = 759 -> false
    expect(
      hasHandDockThreat(
        makeBossSnap([{ x: 800, y: 762, lit: true, chargeProgress: 0 }]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(true);
    expect(
      hasHandDockThreat(
        makeBossSnap([{ x: 800, y: 759, lit: true, chargeProgress: 0 }]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(false);

    // 3) Charging unlit pillar (chargeProgress > 0 -> r=40): y = 762 -> true
    expect(
      hasHandDockThreat(
        makeBossSnap([{ x: 800, y: 762, lit: false, chargeProgress: 0.45 }]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(true);

    // 4) Non-finite coordinates safely skipped; valid subsequent pillar still detected
    expect(
      hasHandDockThreat(
        makeBossSnap([
          { x: Number.NaN, y: 850, lit: true, chargeProgress: 1 },
          { x: 800, y: Number.POSITIVE_INFINITY, lit: true, chargeProgress: 1 },
        ]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(false);
    expect(
      hasHandDockThreat(
        makeBossSnap([
          { x: Number.NaN, y: 850, lit: true, chargeProgress: 1 },
          { x: 800, y: 850, lit: false, chargeProgress: 0 },
        ]),
        L,
        R,
        T,
        B,
      ),
    ).toBe(true);
  });

  it('gates empty-dash feedback strictly on live combat, 0 charges, inactive dash, expired cooldown, and finite inputs', () => {
    expect(EMPTY_DASH_FEEDBACK_COOLDOWN_SEC).toBe(0.38);

    // True when live combat, not replaying, 0 charges, not mid-dash, cooldown <= 0
    expect(
      shouldTriggerEmptyDashFeedback({
        phase: 'combat',
        replaying: false,
        dashCharges: 0,
        dashActiveTimer: 0,
        cooldownRemaining: 0,
      }),
    ).toBe(true);

    // False across non-combat phases, replay, remaining charges, active dash, or active cooldown
    for (const bad of [
      { phase: 'shop', replaying: false, dashCharges: 0, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'victory', replaying: false, dashCharges: 0, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'defeat', replaying: false, dashCharges: 0, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'combat', replaying: true, dashCharges: 0, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'combat', replaying: false, dashCharges: 1, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'combat', replaying: false, dashCharges: 2, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'combat', replaying: false, dashCharges: 0, dashActiveTimer: 0.12, cooldownRemaining: 0 },
      { phase: 'combat', replaying: false, dashCharges: 0, dashActiveTimer: 0, cooldownRemaining: 0.15 },
      { phase: 'combat', replaying: false, dashCharges: Number.NaN, dashActiveTimer: 0, cooldownRemaining: 0 },
      { phase: 'combat', replaying: false, dashCharges: 0, dashActiveTimer: Number.NaN, cooldownRemaining: 0 },
      { phase: 'combat', replaying: false, dashCharges: 0, dashActiveTimer: 0, cooldownRemaining: Number.NaN },
      { phase: 'combat', replaying: false, dashCharges: Number.NEGATIVE_INFINITY, dashActiveTimer: 0, cooldownRemaining: 0 },
    ]) {
      expect(shouldTriggerEmptyDashFeedback(bad)).toBe(false);
    }
  });

  it('displays ArenaRenderer.showDashRechargingCue() even when showDamageNumbers=false, uses high-contrast non-red ink, and ignores non-finite coordinates', () => {
    const { scene } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      floatingNumbers: Array<{
        active: boolean;
        x: number;
        y: number;
        text: {
          text: string;
          visible: boolean;
          style: {
            color?: string;
            stroke?: string;
            strokeThickness?: number;
          };
        };
      }>;
      activeFloatingCount: number;
    };

    // Explicitly turn OFF combat damage numbers
    renderer.setShowDamageNumbers(false);
    expect(renderer.getShowDamageNumbers()).toBe(false);

    // Non-finite coords safely ignored
    renderer.showDashRechargingCue(Number.NaN, 400);
    renderer.showDashRechargingCue(500, Number.POSITIVE_INFINITY);
    renderer.showDashRechargingCue(Number.NEGATIVE_INFINITY, Number.NaN);
    expect(internal.activeFloatingCount).toBe(0);

    // Valid player position spawns 「冲刺充能中」 despite showDamageNumbers === false
    renderer.showDashRechargingCue(500, 420);
    expect(internal.activeFloatingCount).toBe(1);
    const cue = internal.floatingNumbers.find((fn) => fn.active);
    expect(cue).toBeDefined();
    expect(cue!.text.visible).toBe(true);
    expect(cue!.text.text).toBe('冲刺充能中');
    expect(cue!.y).toBe(418); // clamped safely below top HUD (scrollY 296 + 122px WickBar safe inset)
    // Deep pine-slate ink (#2C3E4A) + warm xuan-paper stroke (#F8F4EA): AAA contrast on #F4EFE2, zero §7 red/orange
    expect(cue!.text.style.color).toBe('#2C3E4A');
    expect(cue!.text.style.stroke).toBe('#F8F4EA');
    expect(cue!.text.style.strokeThickness).toBeGreaterThanOrEqual(2);

    // Advances & fades cleanly to inactive over 0.6s of render ticks
    const sim = new CombatSim({ seed: 'ux-fix4-cue', night: 1, startingWeapons: [] });
    const snap = sim.getSnapshot();
    for (let i = 0; i < 40; i++) {
      renderer.render(snap, 1 / 60);
    }
    expect(internal.activeFloatingCount).toBe(0);
    expect(cue!.text.visible).toBe(false);

    renderer.destroy();
  });

  it('plays restrained wooden double-knock in SynthAudio.playActionUnavailable() safely across un-unlocked, muted, mock WebAudio, throttled & non-finite clock states', () => {
    // 1) Safe no-op without WebAudio AudioContext
    const bareAudio = new SynthAudio();
    expect(() => bareAudio.playActionUnavailable()).not.toThrow();
    bareAudio.setMuted(true);
    expect(() => bareAudio.playActionUnavailable()).not.toThrow();
    bareAudio.destroy();

    // 2) Mock WebAudio context verifies finite low-gain muted wooden double-knock, 0.14s throttle & mute/NaN guards
    const audio = new SynthAudio();
    const oscStarts: number[] = [];
    const oscStops: number[] = [];
    const freqParams: number[] = [];
    const gainParams: number[] = [];
    let currentTime = 1.5;

    const makeParam = (sink: number[]) => ({
      value: 0,
      setValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        sink.push(v);
      },
      linearRampToValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        sink.push(v);
      },
      exponentialRampToValueAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        sink.push(v);
      },
      setTargetAtTime(v: number, t: number) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(t)).toBe(true);
        sink.push(v);
      },
    });

    const mockMasterGain = { gain: makeParam([]), connect() {} };
    const mockCtx = {
      get currentTime() { return currentTime; },
      state: 'running',
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createOscillator: () => ({
        type: 'sine',
        frequency: makeParam(freqParams),
        connect() {},
        start(t: number) {
          expect(Number.isFinite(t)).toBe(true);
          oscStarts.push(t);
        },
        stop(t: number) {
          expect(Number.isFinite(t)).toBe(true);
          oscStops.push(t);
        },
      }),
      createBiquadFilter: () => ({
        type: 'lowpass',
        frequency: makeParam([]),
        Q: makeParam([]),
        connect() {},
      }),
      createGain: () => ({
        gain: makeParam(gainParams),
        connect() {},
      }),
    };

    const internal = audio as unknown as {
      ctx: unknown;
      masterGain: unknown;
    };
    internal.ctx = mockCtx;
    internal.masterGain = mockMasterGain;

    // First trigger produces 2 short wooden taps (~220Hz -> 172Hz, peak gain <= 0.1, total span ~0.06s)
    audio.playActionUnavailable();
    expect(oscStarts.length).toBe(2);
    expect(oscStops.length).toBe(2);
    expect(Math.max(...freqParams)).toBeLessThanOrEqual(240);
    expect(Math.min(...freqParams)).toBeGreaterThanOrEqual(160);
    expect(Math.max(...gainParams)).toBeLessThanOrEqual(0.1);
    expect(oscStops[1] - oscStarts[0]).toBeLessThanOrEqual(0.08);

    // Immediate repeat within 0.14s throttle is suppressed
    currentTime = 1.55;
    audio.playActionUnavailable();
    expect(oscStarts.length).toBe(2);

    // After 0.14s throttle window expires, plays again cleanly
    currentTime = 1.72;
    audio.playActionUnavailable();
    expect(oscStarts.length).toBe(4);

    // Muted or non-finite / negative audio clock safely suppressed
    audio.setMuted(true);
    currentTime = 2.0;
    audio.playActionUnavailable();
    expect(oscStarts.length).toBe(4);

    audio.setMuted(false);
    currentTime = Number.NaN;
    audio.playActionUnavailable();
    currentTime = -1;
    audio.playActionUnavailable();
    expect(oscStarts.length).toBe(4);

    audio.destroy();
  });
});

describe('Nights 2–3 First-Encounter Diegetic Threat Callouts (Onboarding Block 2)', () => {
  it('spawns one-shot §7-safe first-encounter threat cues for paper_kite, folding_fan, talisman_doll & lantern_ghost, clamps edges, preserves mask across resetTransientVfx(), and resets via resetFirstEncounterCues()', () => {
    const { scene } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(
      scene as unknown as Phaser.Scene,
      DEFAULT_ARENA_CONFIG,
    );
    try {
      const internal = renderer as unknown as {
        floatingNumbers: Array<{
          active: boolean;
          x: number;
          y: number;
          vy: number;
          maxLife: number;
          isMajor: boolean;
          text: {
            visible: boolean;
            text: string;
            style: { color?: string; stroke?: string; strokeThickness?: number };
          };
        }>;
        activeFloatingCount: number;
        hazardGraphics: { ops: StubGraphicsOps };
        bossHudBarGraphics: { ops: StubGraphicsOps };
      };

      // Bypasses showDamageNumbers=false
      renderer.setShowDamageNumbers(false);

      // Non-finite coords MUST return false WITHOUT consuming bitmask
      expect(renderer.showFirstEncounterCue('paper_kite', Number.NaN, 300)).toBe(false);
      expect(renderer.showFirstEncounterCue('lantern_ghost', 500, Number.POSITIVE_INFINITY)).toBe(false);
      expect(internal.activeFloatingCount).toBe(0);

      // Edge-clamping test on paper_kite (spawned at extreme corner 0, 0)
      expect(renderer.showFirstEncounterCue('paper_kite', 0, 0)).toBe(true);
      // Immediate duplicate MUST be suppressed
      expect(renderer.showFirstEncounterCue('paper_kite', 500, 500)).toBe(false);

      expect(renderer.showFirstEncounterCue('folding_fan', 900, 420)).toBe(true);
      expect(renderer.showFirstEncounterCue('talisman_doll', 600, 480)).toBe(true);
      expect(renderer.showFirstEncounterCue('lantern_ghost', 2000, 2000)).toBe(true);
      expect(internal.activeFloatingCount).toBe(4);

      const active = internal.floatingNumbers.filter((fn) => fn.active);
      const byLabel = new Map(active.map((fn) => [fn.text.text, fn]));

      expect(byLabel.has('纸鸢狙击 · 走位避弹')).toBe(true);
      expect(byLabel.has('折扇三镖 · 错身闪避')).toBe(true);
      expect(byLabel.has('符纸分裂 · 范围清场')).toBe(true);
      expect(byLabel.has('灯鬼将爆 · 速离红圈！')).toBe(true);

      // Edge clamping bounds (wallInset + 72..width - wallInset - 72, wallInset + 64..height - wallInset - 72)
      const kiteCue = byLabel.get('纸鸢狙击 · 走位避弹')!;
      const ghostCue = byLabel.get('灯鬼将爆 · 速离红圈！')!;
      expect(kiteCue.x).toBeGreaterThanOrEqual(DEFAULT_ARENA_CONFIG.wallInset + 69);
      expect(kiteCue.y).toBeGreaterThanOrEqual(DEFAULT_ARENA_CONFIG.wallInset + 64);
      expect(ghostCue.x).toBeLessThanOrEqual(DEFAULT_ARENA_CONFIG.width - DEFAULT_ARENA_CONFIG.wallInset - 69);
      expect(ghostCue.y).toBeLessThanOrEqual(DEFAULT_ARENA_CONFIG.height - DEFAULT_ARENA_CONFIG.wallInset - 72);

      // §7-safe non-red colors, warm xuan-paper outline, major priority & 1.25s readable lifespan
      for (const fn of active) {
        expect(fn.isMajor).toBe(true);
        expect(fn.maxLife).toBeCloseTo(1.25, 2);
        expect(fn.vy).toBe(-20);
        expect(fn.text.style.stroke).toBe('#F8F4EA');
        expect((fn.text.style.color ?? '').toLowerCase()).not.toBe('#c8412d');
      }

      // Zero hazardGraphics / bossHudBarGraphics triangle or earcut pollution
      expect(internal.hazardGraphics.ops.fillTriangle).toBe(0);
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);
      expect(internal.bossHudBarGraphics.ops.fillTriangle).toBe(0);
      expect(internal.bossHudBarGraphics.ops.fillPath).toBe(0);

      // resetTransientVfx() (e.g. Night 2 -> Night 3 shop transition) MUST preserve seen mask so N2 cues don't repeat on N3
      renderer.resetTransientVfx(700, 500);
      expect(renderer.showFirstEncounterCue('paper_kite', 700, 500)).toBe(false);
      expect(renderer.showFirstEncounterCue('lantern_ghost', 700, 500)).toBe(false);

      // resetFirstEncounterCues() (fresh run / retry) clears mask cleanly
      renderer.resetFirstEncounterCues();
      expect(renderer.showFirstEncounterCue('paper_kite', 700, 500)).toBe(true);
      expect(renderer.showFirstEncounterCue('lantern_ghost', 700, 500)).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  it('spawns §7-safe burnout (normal vs ink_seal) and first elemental fusion discovery cues with per-night vs per-run deduplication, prototype guards, and clean resets', () => {
    const { scene } = createStubScene(1280, 720);
    const renderer = new ArenaRenderer(
      scene as unknown as Phaser.Scene,
      DEFAULT_ARENA_CONFIG,
    );
    try {
      const internal = renderer as unknown as {
        floatingNumbers: Array<{
          active: boolean;
          y: number;
          maxLife: number;
          isMajor: boolean;
          text: { text: string; style: { color?: string; stroke?: string } };
        }>;
        activeFloatingCount: number;
      };
      renderer.setShowDamageNumbers(false);

      // Non-finite coords & invalid / prototype-chain fusion keys MUST return false without consuming flags
      expect(renderer.showCardBurnoutDiscoveryCue(Number.NaN, 400, false)).toBe(false);
      expect(renderer.showFirstFusionDiscoveryCue(Number.NaN, 400, 'ember_frost')).toBe(false);
      expect(
        renderer.showFirstFusionDiscoveryCue(
          500,
          400,
          'toString' as unknown as 'ember_frost',
        ),
      ).toBe(false);
      expect(internal.activeFloatingCount).toBe(0);

      // 1) Normal burnout fires once per night, then dedups
      expect(renderer.showCardBurnoutDiscoveryCue(700, 500, false)).toBe(true);
      expect(renderer.showCardBurnoutDiscoveryCue(700, 500, true)).toBe(false);
      const normalBurn = internal.floatingNumbers.find(
        (fn) => fn.active && fn.text.text === '满手 8 张 · 最左牌燃尽',
      );
      expect(normalBurn).toBeDefined();
      expect(normalBurn!.text.style.color).toBe('#6B4710');
      expect(normalBurn!.text.style.stroke).toBe('#F8F4EA');
      expect(normalBurn!.isMajor).toBe(true);
      expect(normalBurn!.maxLife).toBeCloseTo(1.35, 2);

      // 2) First elemental fusion fires once per run with single-source FUSION_META name & clears player-overhead score float (y - 58)
      expect(renderer.showFirstFusionDiscoveryCue(700, 500, 'ember_frost')).toBe(true);
      expect(renderer.showFirstFusionDiscoveryCue(700, 500, 'frost_thunder')).toBe(false);
      const fusionCue = internal.floatingNumbers.find(
        (fn) => fn.active && fn.text.text === '双元融合 · 【蒸汽爆】',
      );
      expect(fusionCue).toBeDefined();
      expect(fusionCue!.y).toBe(442);
      expect(fusionCue!.text.style.color).toBe('#2B4A6F');
      expect(fusionCue!.text.style.stroke).toBe('#F8F4EA');
      expect(fusionCue!.maxLife).toBeCloseTo(1.45, 2);

      // 3) resetTransientVfx() (next night) re-arms per-night burnout cue (ink_seal variant!) while preserving per-run fusion dedup
      renderer.resetTransientVfx(700, 500);
      expect(renderer.showFirstFusionDiscoveryCue(700, 500, 'ember_shadow')).toBe(false);
      expect(renderer.showCardBurnoutDiscoveryCue(700, 500, true)).toBe(true);
      const sealBurn = internal.floatingNumbers.find(
        (fn) => fn.active && fn.text.text === '墨封燃尽 · 溢墨增威',
      );
      expect(sealBurn).toBeDefined();
      expect(sealBurn!.text.style.color).toBe('#1F6E78');

      // 4) resetFirstEncounterCues() (fresh run) re-arms BOTH burnout and fusion cues
      renderer.resetFirstEncounterCues();
      expect(renderer.showCardBurnoutDiscoveryCue(700, 500, false)).toBe(true);
      expect(renderer.showFirstFusionDiscoveryCue(700, 500, 'frost_thunder')).toBe(true);
      expect(
        internal.floatingNumbers.some(
          (fn) => fn.active && fn.text.text === '双元融合 · 【霜雷破】',
        ),
      ).toBe(true);
    } finally {
      renderer.destroy();
    }
  });
});
