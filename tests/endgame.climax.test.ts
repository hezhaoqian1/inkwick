import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_NIGHT,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_NIGHT,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_NIGHT,
  type CombatSnapshot,
} from '../src/sim/combat';
import type { SimEvent } from '../src/sim/contracts';
import { SynthAudio } from '../src/audio/SynthAudio';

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

import {
  ArenaRenderer,
  computeEndgamePressureAtmosphere,
  computeEndgameVictoryClimaxState,
} from '../src/render/ArenaRenderer';

function createStubScene() {
  const makeGraphics = () => {
    const ops = {
      fillRect: 0,
      strokeRect: 0,
      lineBetween: 0,
      fillTriangle: 0,
      strokePath: 0,
      fillCircle: 0,
      strokeCircle: 0,
      fillEllipse: 0,
      fillRoundedRect: 0,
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
      fillRoundedRect() { ops.fillRoundedRect += 1; return g; },
      strokeRoundedRect() { return g; },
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
      fillPath() { return g; },
      destroy() {},
    };
    return g;
  };

  const makeText = (_x: number, _y: number, init: string, initStyle?: Record<string, unknown>) => {
    const t = {
      text: init,
      style: {
        color: typeof initStyle?.color === 'string' ? initStyle.color : '#000',
        stroke: typeof initStyle?.stroke === 'string' ? initStyle.stroke : '#fff',
        strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
      },
      visible: true,
      alpha: 1,
      x: 0,
      y: 0,
      width: 240,
      height: 22,
      setText(v: string) { t.text = v; return t; },
      setColor(c: string) { t.style.color = c; return t; },
      setStroke(s: string, th?: number) {
        t.style.stroke = s;
        if (typeof th === 'number') t.style.strokeThickness = th;
        return t;
      },
      setOrigin() { return t; },
      setDepth() { return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition(nx: number, ny: number) { t.x = nx; t.y = ny; return t; },
      setScale() { return t; },
      setAlpha(a: number) { t.alpha = a; return t; },
      setFontSize() { return t; },
      setFontFamily() { return t; },
      updateText() { return t; },
      setStyle() { return t; },
      setWordWrapWidth() { return t; },
      destroy() {},
    };
    return t;
  };

  const makeImage = () => {
    const img = {
      visible: true,
      alpha: 1,
      isTinted: false,
      x: 0,
      y: 0,
      texture: { key: 'stub' },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      setOrigin() { return img; },
      setDepth() { return img; },
      setScrollFactor() { return img; },
      setDisplaySize() { return img; },
      setBlendMode() { return img; },
      setAlpha(a: number) { img.alpha = a; return img; },
      setScale() { return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setRotation() { return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setTint() { img.isTinted = true; return img; },
      setTintFill() { img.isTinted = true; return img; },
      clearTint() { img.isTinted = false; return img; },
      destroy() {},
    };
    return img;
  };

  const makeContainer = () => {
    const c = {
      visible: true,
      x: 0,
      y: 0,
      add() { return c; },
      setDepth() { return c; },
      setScrollFactor() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition(nx: number, ny: number) { c.x = nx; c.y = ny; return c; },
      setRotation() { return c; },
      setY(ny: number) { c.y = ny; return c; },
      setAlpha() { return c; },
      setScale() { return c; },
      destroy() {},
    };
    return c;
  };

  const cam = {
    width: 1280,
    height: 720,
    zoom: 1,
    scrollX: 160,
    scrollY: 240,
    setBounds() {},
    setZoom() {},
    centerOn() {},
    setScroll(x: number, y: number) { cam.scrollX = x; cam.scrollY = y; },
  };

  return {
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
    textures: { exists: () => true },
    add: {
      rectangle: () => makeImage(),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string, st?: Record<string, unknown>) => makeText(x, y, txt, st),
      image: () => makeImage(),
      tileSprite: () => makeImage(),
      container: () => makeContainer(),
    },
  };
}

describe('Endgame Boss Killing-Blow Dawn Victory Climax', () => {
  it('computes monotonic receding ink-sea inset, bounded dawn wash, reduced-motion caps, and NaN safety', () => {
    const early = computeEndgameVictoryClimaxState('ink_sea_lord', 0.05, 1.5, 270, false);
    const mid = computeEndgameVictoryClimaxState('ink_sea_lord', 0.65, 1.5, 270, false);
    const late = computeEndgameVictoryClimaxState('ink_sea_lord', 1.35, 1.5, 270, false);

    expect(early.recedingInset).toBeCloseTo(270, 1);
    expect(mid.recedingInset).toBeGreaterThan(20);
    expect(mid.recedingInset).toBeLessThan(240);
    expect(late.recedingInset).toBe(0);
    expect(mid.tideCrestAlpha).toBeGreaterThan(0.4);
    expect(mid.dawnWashAlpha).toBeGreaterThan(0.1);
    expect(mid.dawnWashAlpha).toBeLessThanOrEqual(0.22);
    expect(mid.bannerAlpha).toBe(1);
    expect(mid.escortFadeAlpha).toBeLessThan(0.2);

    const reduced = computeEndgameVictoryClimaxState('ink_sea_lord', 0.65, 1.5, 270, true);
    expect(reduced.dawnWashAlpha).toBeLessThanOrEqual(0.14);

    const n14 = computeEndgameVictoryClimaxState('thousand_lantern_pavilion', 0.4, 1.15, 270, false);
    expect(n14.recedingInset).toBe(0);
    expect(n14.escortFadeAlpha).toBe(1);
    expect(n14.dawnWashAlpha).toBeGreaterThan(0);
    expect(n14.dawnWashAlpha).toBeLessThanOrEqual(0.11);

    const nanSafe = computeEndgameVictoryClimaxState('ink_sea_lord', Number.NaN, 0, Number.NaN, false);
    expect(Number.isFinite(nanSafe.recedingInset)).toBe(true);
    expect(Number.isFinite(nanSafe.dawnWashAlpha)).toBe(true);
    expect(nanSafe.recedingInset).toBe(0);
  });

  it('renders Night 20 receding ink sea, golden dawn wash, victory banner, escort dissolve & trash-text suppression with zero earcut and zero sim drift', () => {
    const scene = createStubScene();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);

    const sim = new CombatSim({
      seed: 'endgame-climax-n20-test',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, 800, 480);
    const escort = sim.spawnEnemy('shadow_umbrella', 900, 560);
    // Simulate Phase 3 270px ink sea cached from live combat before killing blow
    const liveSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      boss: {
        ...sim.getSnapshot().boss!,
        phase: 3,
        inkSeaInset: 270,
        inkSeaTargetInset: 270,
      },
    };
    renderer.render(liveSnap, 1 / 60);

    // Emit Ink Sea Lord killing blow (sim boss resets to null on kill!)
    const killEvents: SimEvent[] = [
      {
        type: 'enemy_killed',
        tick: 100,
        enemyId: boss.id,
        kind: INK_SEA_LORD_ID,
        x: 800,
        y: 480,
        elite: false,
      },
    ];
    renderer.onSimEvents(killEvents, null);

    // Post-kill combat snapshot during 1.5s victory buffer (boss === null, escort still alive)
    const postKillSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      phase: 'combat',
      boss: null,
      enemies: [escort],
    };

    // Trash damage event on escort during victory climax MUST be suppressed
    const internal = renderer as unknown as {
      hazardGraphics: ReturnType<typeof createStubScene>['add']['graphics'] extends () => infer G ? G : never;
      fxGraphics: ReturnType<typeof createStubScene>['add']['graphics'] extends () => infer G ? G : never;
      endgameClimaxGraphics: ReturnType<typeof createStubScene>['add']['graphics'] extends () => infer G ? G : never;
      bossPhaseBannerGraphics: ReturnType<typeof createStubScene>['add']['graphics'] extends () => infer G ? G : never;
      bossPhaseBannerTitleText: { text: string; visible: boolean };
      bossPhaseBannerSubText: { text: string; visible: boolean };
      activeFloatingCount: number;
      enemySprites: Map<number, { alpha: number }>;
    };
    renderer.onSimEvents(
      [{ type: 'damage_dealt', tick: 101, enemyId: escort.id, x: escort.x, y: escort.y, amount: 180, crit: true, isSpell: false }],
      null,
    );
    expect(internal.activeFloatingCount).toBe(0);

    // Advance 0.55s into the 1.5s victory buffer
    for (let f = 0; f < 33; f++) {
      renderer.render(postKillSnap, 1 / 60);
    }

    // 1. Receding Ink Sea drawn on hazardGraphics with zero earcut
    expect(internal.hazardGraphics.ops.fillRect).toBeGreaterThanOrEqual(4);
    expect(internal.hazardGraphics.ops.strokeRect).toBeGreaterThanOrEqual(2);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.arc).toBe(0);

    // 2. Multi-wave golden shatter & dawn rays on fxGraphics with zero earcut
    expect(internal.fxGraphics.ops.strokePath).toBeGreaterThan(0);
    expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(12);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.strokeCircle).toBe(0);
    expect(internal.fxGraphics.ops.arc).toBe(0);

    // 3. Golden sunrise screen veil on endgameClimaxGraphics with zero earcut
    expect(internal.endgameClimaxGraphics.visible).toBe(true);
    expect(internal.endgameClimaxGraphics.ops.fillRect).toBeGreaterThanOrEqual(3);
    expect(internal.endgameClimaxGraphics.ops.fillCircle).toBe(0);

    // 4. Grand calligraphic victory seal banner visible with authentic Chinese title
    expect(internal.bossPhaseBannerTitleText.visible).toBe(true);
    expect(internal.bossPhaseBannerTitleText.text).toBe('「墨海尽退 · 破晓长明」');
    expect(internal.bossPhaseBannerSubText.text).toContain('二十夜');

    // 5. Leftover escort sprite smoothly faded visually
    const escortSprite = internal.enemySprites.get(escort.id);
    expect(escortSprite).toBeDefined();
    expect(escortSprite!.alpha).toBeLessThan(0.4);

    // 6. Transitioning out of combat clears overlay & banner immediately and restores escort alpha to 1
    renderer.render({ ...postKillSnap, phase: 'victory' }, 1 / 60);
    expect(internal.endgameClimaxGraphics.visible).toBe(false);
    expect(internal.bossPhaseBannerTitleText.visible).toBe(false);
    expect(escortSprite!.alpha).toBe(1);

    renderer.destroy();
  });

  it('triggers Night 14 Thousand Lantern Pavilion midpoint victory climax banner & bursts and keeps SynthAudio dawn chime safe', () => {
    const scene = createStubScene();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);

    const sim = new CombatSim({
      seed: 'endgame-climax-n14-test',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const boss = sim.spawnBoss(THOUSAND_LANTERNS_ID, 800, 480);
    renderer.onSimEvents(
      [{ type: 'enemy_killed', tick: 50, enemyId: boss.id, kind: THOUSAND_LANTERNS_ID, x: 800, y: 480, elite: false }],
      null,
    );

    const postKillSnap: CombatSnapshot = {
      ...sim.getSnapshot(),
      phase: 'combat',
      boss: null,
      enemies: [],
    };
    for (let f = 0; f < 16; f++) {
      renderer.render(postKillSnap, 1 / 60);
    }

    const internal = renderer as unknown as {
      fxGraphics: { ops: { lineBetween: number; fillCircle: number; arc: number } };
      endgameClimaxGraphics: { visible: boolean };
      bossPhaseBannerTitleText: { text: string; visible: boolean };
    };
    expect(internal.bossPhaseBannerTitleText.visible).toBe(true);
    expect(internal.bossPhaseBannerTitleText.text).toBe('「千灯熄尽 · 夜雾初散」');
    expect(internal.endgameClimaxGraphics.visible).toBe(true);
    expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(8);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.arc).toBe(0);

    renderer.destroy();

    // SynthAudio dawn chime executes cleanly without WebAudio errors in headless env
    const audio = new SynthAudio();
    expect(() => audio.playInkSeaVictoryChime()).not.toThrow();
    audio.destroy();
  });

  it('escalates N14-N20 endgame pressure atmosphere while keeping N1-N13 strictly untouched, and adds N20 P3 <= 20% final-stretch urgency without disturbing Boss HUD triangleOps', () => {
    const sim = new CombatSim({
      seed: 'endgame-pressure-test',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim.spawnBoss(INK_SEA_LORD_ID, 800, 480);
    const baseBoss = sim.getSnapshot().boss!;

    // 1. Pure resolver checks: N1-N13 = 0, N14 < N19 < N20 P1 < P2 < P3 < P3 final stretch
    const n7 = computeEndgamePressureAtmosphere(7, null, 'combat', 1.0, false);
    const n13 = computeEndgamePressureAtmosphere(13, null, 'combat', 1.0, false);
    const n14 = computeEndgamePressureAtmosphere(14, null, 'combat', 1.0, false);
    const n19 = computeEndgamePressureAtmosphere(19, null, 'combat', 1.0, false);
    const n20P1 = computeEndgamePressureAtmosphere(20, { ...baseBoss, phase: 1, hp: 750_000 }, 'combat', 1.0, false);
    const n20P2 = computeEndgamePressureAtmosphere(20, { ...baseBoss, phase: 2, hp: 450_000 }, 'combat', 1.0, false);
    const n20P3 = computeEndgamePressureAtmosphere(20, { ...baseBoss, phase: 3, hp: 250_000 }, 'combat', 1.0, false);
    const n20Final = computeEndgamePressureAtmosphere(20, { ...baseBoss, phase: 3, hp: 120_000, phaseTransitionTimer: 0 }, 'combat', 0.2, false);
    const n20FinalReduced = computeEndgamePressureAtmosphere(20, { ...baseBoss, phase: 3, hp: 120_000, phaseTransitionTimer: 0 }, 'combat', 0.2, true);
    const nanSafe = computeEndgamePressureAtmosphere(Number.NaN, null, 'combat', Number.NaN, false);

    expect(n7.inkFrameAlpha).toBe(0);
    expect(n13.inkFrameAlpha).toBe(0);
    expect(n14.inkFrameAlpha).toBeGreaterThan(0);
    expect(n19.inkFrameAlpha).toBeGreaterThan(n14.inkFrameAlpha);
    expect(n20P1.inkFrameAlpha).toBeGreaterThan(n19.inkFrameAlpha);
    expect(n20P2.inkFrameAlpha).toBeGreaterThan(n20P1.inkFrameAlpha);
    expect(n20P2.crimsonCornerAlpha).toBeGreaterThan(0);
    expect(n20P3.inkFrameAlpha).toBeGreaterThan(n20P2.inkFrameAlpha);
    expect(n20P3.isFinalStretch).toBe(false);
    expect(n20Final.isFinalStretch).toBe(true);
    expect(n20Final.bossBarUrgency).toBeGreaterThan(0);
    expect(n20FinalReduced.bossBarUrgency).toBeCloseTo(0.8, 3);
    expect(nanSafe.inkFrameAlpha).toBe(0);

    // 2. Renderer integration: N13 hidden (0 ops), N20 P3 <= 20% visible with zero earcut, 决胜残息 HUD title & exact 2 Boss HUD triangles
    const scene = createStubScene();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      endgamePressureGraphics: { visible: boolean; ops: { fillRect: number; lineBetween: number; fillCircle: number; arc: number } };
      bossHudBarGraphics: { ops: { fillTriangle: number; strokeRect: number } };
      bossHudTitleText: { text: string };
    };

    const baseSnap = sim.getSnapshot();
    renderer.render({ ...baseSnap, night: 13, boss: null }, 1 / 60);
    expect(internal.endgamePressureGraphics.visible).toBe(false);

    const p3FinalBoss = {
      ...baseBoss,
      phase: 3,
      hp: 120_000,
      maxHp: 900_000,
      phaseTransitionTimer: 0,
      exposeTimer: 0,
      inkSeaInset: 270,
      inkSeaTargetInset: 270,
    };
    renderer.render(
      {
        ...baseSnap,
        night: 20,
        boss: p3FinalBoss,
        enemies: baseSnap.enemies.map((e) => (e.isBoss ? { ...e, hp: 120_000, maxHp: 900_000, bossPhase: 3 } : e)),
      },
      1 / 60,
    );
    expect(internal.endgamePressureGraphics.visible).toBe(true);
    expect(internal.endgamePressureGraphics.ops.fillRect).toBeGreaterThanOrEqual(8);
    expect(internal.endgamePressureGraphics.ops.lineBetween).toBe(8);
    expect(internal.endgamePressureGraphics.ops.fillCircle).toBe(0);
    expect(internal.endgamePressureGraphics.ops.arc).toBe(0);
    expect(internal.bossHudTitleText.text).toBe('灯魇 · 墨海之主 · 三相 · 决胜残息');
    expect(internal.bossHudBarGraphics.ops.fillTriangle).toBe(2);

    // 3. Killing Ink Sea Lord immediately yields dark pressure overlay to the golden dawn climax
    renderer.onSimEvents(
      [{ type: 'enemy_killed', tick: 200, enemyId: baseBoss.enemyId, kind: INK_SEA_LORD_ID, x: 800, y: 480, elite: false }],
      null,
    );
    renderer.render({ ...baseSnap, night: 20, boss: null, enemies: [] }, 1 / 60);
    expect(internal.endgamePressureGraphics.visible).toBe(false);

    renderer.destroy();
  });

  it('renders Night 7 Paper Judge 1.0s victory climax banner & seal rays (zero earcut) and fires HUD-safe N14 Lamp 7+ 灯柱逆旋 callout on spin reversal', () => {
    // 1. Pure curve checks for paper_judge (lighter than N14/N20, reduced-motion capped, NaN-safe)
    const n7Mid = computeEndgameVictoryClimaxState('paper_judge', 0.4, 1.0, 270, false);
    const n7Reduced = computeEndgameVictoryClimaxState('paper_judge', 0.4, 1.0, 270, true);
    const n7Nan = computeEndgameVictoryClimaxState('paper_judge', Number.NaN, 0, Number.NaN, false);
    expect(n7Mid.recedingInset).toBe(0);
    expect(n7Mid.escortFadeAlpha).toBe(1);
    expect(n7Mid.dawnWashAlpha).toBeGreaterThan(0);
    expect(n7Mid.dawnWashAlpha).toBeLessThanOrEqual(0.085);
    expect(n7Mid.bannerAlpha).toBe(1);
    expect(n7Reduced.dawnWashAlpha).toBeLessThanOrEqual(0.05);
    expect(Number.isFinite(n7Nan.dawnWashAlpha)).toBe(true);

    // 2. Killing N7 Paper Judge activates 1.0s victory climax with zero earcut
    const scene = createStubScene();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    try {
      const sim7 = new CombatSim({
        seed: 'n7-paper-judge-climax',
        night: PAPER_JUDGE_NIGHT,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      const judge = sim7.spawnBoss(PAPER_JUDGE_ID, 800, 480);
      renderer.onSimEvents(
        [{ type: 'enemy_killed', tick: 150, enemyId: judge.id, kind: PAPER_JUDGE_ID, x: 800, y: 480, elite: false }],
        null,
      );
      const postKillSnap: CombatSnapshot = {
        ...sim7.getSnapshot(),
        night: PAPER_JUDGE_NIGHT,
        phase: 'combat',
        boss: null,
        enemies: [],
      };
      for (let f = 0; f < 16; f++) {
        renderer.render(postKillSnap, 1 / 60);
      }
      const internal = renderer as unknown as {
        fxGraphics: { ops: { lineBetween: number; fillCircle: number; arc: number } };
        endgameClimaxGraphics: { visible: boolean };
        bossPhaseBannerTitleText: { text: string; visible: boolean };
        bossPhaseBannerSubText: { text: string };
        floatingNumbers: Array<{ active: boolean; x: number; y: number; text: { text: string } }>;
      };
      expect(internal.bossPhaseBannerTitleText.visible).toBe(true);
      expect(internal.bossPhaseBannerTitleText.text).toBe('「朱笔折墨 · 判官伏诛」');
      expect(internal.bossPhaseBannerSubText.text).toBe('初关既破 · 踏入中盘夜局');
      expect(internal.endgameClimaxGraphics.visible).toBe(true);
      expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(8);
      expect(internal.fxGraphics.ops.fillCircle).toBe(0);
      expect(internal.fxGraphics.ops.arc).toBe(0);

      // Expires cleanly after 1.0s buffer
      for (let f = 0; f < 60; f++) {
        renderer.render(postKillSnap, 1 / 60);
      }
      expect(internal.endgameClimaxGraphics.visible).toBe(false);
      expect(internal.bossPhaseBannerTitleText.visible).toBe(false);

      // 3. N14 Thousand Lantern Pavilion Lamp 7+ spin reversal fires HUD-safe '灯柱逆旋' even when showDamageNumbers = false
      const sim14 = new CombatSim({
        seed: 'n14-spin-reverse-cue',
        night: THOUSAND_LANTERNS_NIGHT,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      const pavBoss = sim14.spawnBoss(THOUSAND_LANTERNS_ID, 800, 360);
      renderer.resetTransientVfx(800, 560);
      renderer.setBossHudTopY(112);
      renderer.setShowDamageNumbers(false);
      const snap14Base = sim14.getSnapshot();
      const bossSnap14 = snap14Base.boss!;
      // Settle camera so Boss sits near top beneath the Boss HP bar
      for (let f = 0; f < 12; f++) {
        renderer.render(
          {
            ...snap14Base,
            night: THOUSAND_LANTERNS_NIGHT,
            player: { ...snap14Base.player, x: 800, y: 560 },
            boss: { ...bossSnap14, pillarSpinDir: 1 },
          },
          1 / 60,
        );
      }
      expect(internal.floatingNumbers.some((f) => f.active && f.text.text === '灯柱逆旋')).toBe(false);

      renderer.render(
        {
          ...snap14Base,
          night: THOUSAND_LANTERNS_NIGHT,
          player: { ...snap14Base.player, x: 800, y: 560 },
          boss: { ...bossSnap14, pillarSpinDir: -1 },
        },
        1 / 60,
      );
      const spinCue = internal.floatingNumbers.find((f) => f.active && f.text.text === '灯柱逆旋') as
        | { active: boolean; x: number; y: number; text: { text: string; style: { color: string; stroke: string } } }
        | undefined;
      expect(spinCue).toBeDefined();
      const camScrollY = (scene as unknown as { cameras: { main: { scrollY: number } } }).cameras.main.scrollY;
      // Must clear the opaque depth(38) Boss HP bar (top 112 + height 47 = 159)
      expect(spinCue!.y - camScrollY).toBeGreaterThanOrEqual(112 + 54);
      expect(spinCue!.text.style.color).toBe('#6B4710');
      expect(spinCue!.text.style.stroke).toBe('#F8F4EA');
      expect(internal.fxGraphics.ops.fillCircle).toBe(0);
      expect(internal.fxGraphics.ops.arc).toBe(0);

      // 4. Off-camera Boss suppresses '灯柱逆旋' cleanly
      renderer.resetTransientVfx(200, 200);
      pavBoss.x = 1580;
      pavBoss.y = 1120;
      const offSnap = sim14.getSnapshot();
      renderer.render(
        {
          ...offSnap,
          night: THOUSAND_LANTERNS_NIGHT,
          player: { ...offSnap.player, x: 200, y: 200 },
          boss: { ...offSnap.boss!, pillarSpinDir: 1 },
        },
        1 / 60,
      );
      renderer.render(
        {
          ...offSnap,
          night: THOUSAND_LANTERNS_NIGHT,
          player: { ...offSnap.player, x: 200, y: 200 },
          boss: { ...offSnap.boss!, pillarSpinDir: -1 },
        },
        1 / 60,
      );
      expect(internal.floatingNumbers.some((f) => f.active && f.text.text === '灯柱逆旋')).toBe(false);
    } finally {
      renderer.destroy();
    }
  });
});
