import { describe, expect, it, vi } from 'vitest';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';
import { ELEMENT_COLORS, PALETTE, type GamePhase } from '../src/sim/contracts';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: { ADD: 1 },
  },
}));

vi.mock('../src/render/InkTextures', () => ({
  TEXTURE_KEYS: {
    RICE_PAPER: 'rice_paper',
    ARENA_VIGNETTE: 'arena_vignette',
    VIEWPORT_VIGNETTE: 'viewport_vignette',
    PLAYER_LANTERN: 'player_lantern',
    LANTERN_GLOW: 'lantern_glow',
    BOSS_PAPER_JUDGE_BODY: 'boss_body',
    BOSS_PAPER_JUDGE_TABLET: 'boss_tablet',
    BOSS_PAPER_JUDGE_BRUSH: 'boss_brush',
    INK_DROP: 'ink_drop',
    INK_STAIN: 'ink_stain',
    INK_SPLAT: 'ink_splat',
    WEAPON_PAPER_UMBRELLA: 'paper_umbrella',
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

import { SynthAudio } from '../src/audio';
import {
  ArenaRenderer,
  createLowHpFeelScratch,
  CRITICAL_HP_RECOVERY_HYSTERESIS,
  CRITICAL_HP_THRESHOLD,
  LOW_HP_RECOVERY_HYSTERESIS,
  LOW_HP_THRESHOLD,
  resolveLowHpFeel,
  resolveLowHpFeelInto,
  stepLowHpAudioWarning,
} from '../src/render';

function makeStubScene() {
  const makeGraphics = () => {
    const g = {
      depth: 0,
      visible: true,
      clearCount: 0,
      lastFillColor: -1,
      lastFillAlpha: -1,
      lineColors: [] as number[],
      fillColors: [] as number[],
      ops: {
        lineBetween: 0,
        strokePath: 0,
        fillPath: 0,
        arc: 0,
        strokeCircle: 0,
        fillCircle: 0,
        fillTriangle: 0,
      },
      resetCounters() {
        this.clearCount = 0;
        this.lineColors.length = 0;
        this.fillColors.length = 0;
        this.ops.lineBetween = 0;
        this.ops.strokePath = 0;
        this.ops.fillPath = 0;
        this.ops.arc = 0;
        this.ops.strokeCircle = 0;
        this.ops.fillCircle = 0;
        this.ops.fillTriangle = 0;
      },
      setDepth(d: number) {
        this.depth = d;
        return this;
      },
      setScrollFactor() {
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      setAlpha() {
        return this;
      },
      clear() {
        this.clearCount += 1;
        return this;
      },
      fillStyle(color: number, alpha = 1) {
        this.lastFillColor = color;
        this.lastFillAlpha = alpha;
        this.fillColors.push(color);
        return this;
      },
      lineStyle(_w: number, color: number) {
        this.lineColors.push(color);
        return this;
      },
      fillRect() {
        return this;
      },
      strokeRect() {
        return this;
      },
      fillRoundedRect() {
        return this;
      },
      strokeRoundedRect() {
        return this;
      },
      fillCircle() {
        this.ops.fillCircle += 1;
        return this;
      },
      strokeCircle() {
        this.ops.strokeCircle += 1;
        return this;
      },
      fillEllipse() {
        return this;
      },
      strokeEllipse() {
        return this;
      },
      fillTriangle() {
        this.ops.fillTriangle += 1;
        return this;
      },
      lineBetween() {
        this.ops.lineBetween += 1;
        return this;
      },
      beginPath() {
        return this;
      },
      moveTo() {
        return this;
      },
      lineTo() {
        return this;
      },
      arc() {
        this.ops.arc += 1;
        return this;
      },
      closePath() {
        return this;
      },
      strokePath() {
        this.ops.strokePath += 1;
        return this;
      },
      fillPath() {
        this.ops.fillPath += 1;
        return this;
      },
      destroy: vi.fn(),
    };
    return g;
  };

  const makeImage = () => ({
    x: 800,
    y: 600,
    scaleX: 1,
    scaleY: 1,
    alpha: 1,
    rotation: 0,
    tint: 0xffffff,
    isTinted: false,
    visible: true,
    texture: { key: 'player_lantern' },
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
    setScale(sx: number, sy?: number) {
      this.scaleX = sx;
      this.scaleY = sy ?? sx;
      return this;
    },
    setAlpha(a: number) {
      this.alpha = a;
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setDisplaySize() {
      return this;
    },
    setTint(c: number) {
      this.tint = c;
      this.isTinted = true;
      return this;
    },
    setTintFill(c: number) {
      this.tint = c;
      this.isTinted = true;
      return this;
    },
    clearTint() {
      this.isTinted = false;
      return this;
    },
    setBlendMode() {
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setRotation(r: number) {
      this.rotation = r;
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setTexture(k: string) {
      this.texture = { key: k };
      return this;
    },
    destroy: vi.fn(),
  });

  const makeText = () => ({
    x: 0,
    y: 0,
    text: '',
    width: 40,
    visible: true,
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setText(t: string) {
      this.text = t;
      return this;
    },
    setColor() {
      return this;
    },
    setFontSize() {
      return this;
    },
    setFontFamily() {
      return this;
    },
    setStroke() {
      return this;
    },
    updateText() {
      return this;
    },
    setScale() {
      return this;
    },
    setAlpha() {
      return this;
    },
    destroy: vi.fn(),
  });

  const makeContainer = () => ({
    x: 0,
    y: 0,
    visible: true,
    setScrollFactor() {
      return this;
    },
    setDepth() {
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setRotation() {
      return this;
    },
    setY(ny: number) {
      this.y = ny;
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    add() {
      return this;
    },
    destroy: vi.fn(),
  });

  return {
    scale: { width: 1280, height: 720 },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        zoom: 1,
        scrollX: 0,
        scrollY: 0,
        setBounds: vi.fn(),
        setZoom: vi.fn(),
        centerOn: vi.fn(),
        setScroll: vi.fn(),
      },
    },
    textures: { exists: () => true },
    add: {
      rectangle: () => makeImage(),
      tileSprite: () => makeImage(),
      graphics: () => makeGraphics(),
      image: () => makeImage(),
      text: () => makeText(),
      container: () => makeContainer(),
    },
  };
}

describe('Low-HP "灯油告急" & Dodge "避锋" survival feel loop', () => {
  it('resolves resolveLowHpFeel boundaries, non-combat suppression, malformed numeric safety & monotonic severity', () => {
    expect(LOW_HP_THRESHOLD).toBe(0.3);
    expect(CRITICAL_HP_THRESHOLD).toBe(0.18);

    // Exact 30% boundary is NOT low HP
    const at30 = resolveLowHpFeel(30, 100, 'combat');
    expect(at30.hpRatio).toBeCloseTo(0.3, 6);
    expect(at30.isLowHp).toBe(false);
    expect(at30.isCritical).toBe(false);
    expect(at30.severity).toBe(0);
    expect(at30.lanternScaleMult).toBe(1);
    expect(at30.lanternAlphaMult).toBe(1);
    expect(at30.flickerAmp).toBe(0);
    expect(at30.cornerVeilAlpha).toBe(0);

    // 29%: low HP, non-critical
    const at29 = resolveLowHpFeel(29, 100, 'combat');
    expect(at29.isLowHp).toBe(true);
    expect(at29.isCritical).toBe(false);
    expect(at29.severity).toBeGreaterThan(0);
    expect(at29.lanternScaleMult).toBeLessThan(1);
    expect(at29.lanternAlphaMult).toBeLessThan(1);
    expect(at29.flickerAmp).toBeGreaterThan(0.04);
    expect(at29.cornerVeilAlpha).toBeGreaterThan(0.05);
    expect(at29.cornerVeilAlpha).toBeLessThanOrEqual(0.18);

    // 18%: low HP, NOT yet critical; 17%: critical
    expect(resolveLowHpFeel(18, 100, 'combat').isCritical).toBe(false);
    const at17 = resolveLowHpFeel(17, 100, 'combat');
    expect(at17.isLowHp).toBe(true);
    expect(at17.isCritical).toBe(true);

    // Monotonic severity progression as HP falls from 29% -> 17% -> 5% -> 1%
    const at5 = resolveLowHpFeel(5, 100, 'combat');
    const at1 = resolveLowHpFeel(1, 100, 'combat');
    expect(at29.severity).toBeLessThan(at17.severity);
    expect(at17.severity).toBeLessThan(at5.severity);
    expect(at5.severity).toBeLessThan(at1.severity);
    expect(at29.lanternScaleMult).toBeGreaterThan(at17.lanternScaleMult);
    expect(at17.lanternScaleMult).toBeGreaterThan(at1.lanternScaleMult);
    expect(at1.lanternScaleMult).toBeGreaterThanOrEqual(0.76);
    expect(at1.lanternAlphaMult).toBeGreaterThanOrEqual(0.78);
    expect(at1.cornerVeilAlpha).toBeLessThanOrEqual(0.18);

    // Dead (hp <= 0) returns inactive neutral spec
    const dead = resolveLowHpFeel(0, 100, 'combat');
    expect(dead.isLowHp).toBe(false);
    expect(dead.isCritical).toBe(false);
    expect(dead.cornerVeilAlpha).toBe(0);
    expect(resolveLowHpFeel(-15, 100, 'combat').isLowHp).toBe(false);

    // Non-combat phases (shop / victory / defeat) strictly suppress low-HP cues
    const nonCombatPhases: GamePhase[] = ['shop', 'victory', 'defeat'];
    for (const phase of nonCombatPhases) {
      const s = resolveLowHpFeel(10, 100, phase);
      expect(s.isLowHp).toBe(false);
      expect(s.isCritical).toBe(false);
      expect(s.cornerVeilAlpha).toBe(0);
      expect(s.lanternScaleMult).toBe(1);
    }

    // NaN / Infinity / maxHp <= 0 safety
    const badInputs: Array<[number, number]> = [
      [10, 0],
      [10, -100],
      [Number.NaN, 100],
      [20, Number.NaN],
      [Number.POSITIVE_INFINITY, 100],
      [10, Number.POSITIVE_INFINITY],
    ];
    for (const [hp, maxHp] of badInputs) {
      const s = resolveLowHpFeel(hp, maxHp, 'combat');
      expect(s.isLowHp).toBe(false);
      expect(s.isCritical).toBe(false);
      expect(Number.isFinite(s.hpRatio)).toBe(true);
      expect(Number.isFinite(s.severity)).toBe(true);
      expect(Number.isFinite(s.lanternScaleMult)).toBe(true);
      expect(Number.isFinite(s.cornerVeilAlpha)).toBe(true);
    }
  });

  it('evaluates stepLowHpAudioWarning dual-hysteresis state machine with zero-alloc resolveLowHpFeelInto', () => {
    expect(LOW_HP_RECOVERY_HYSTERESIS).toBe(0.34);
    expect(CRITICAL_HP_RECOVERY_HYSTERESIS).toBe(0.22);

    const scratch = createLowHpFeelScratch();
    const state = { wasLowHp: false, wasCritical: false };

    const evalStep = (hp: number, phase: GamePhase = 'combat') => {
      const feel = resolveLowHpFeelInto(hp, 100, phase, scratch);
      expect(feel).toBe(scratch); // strict in-place zero-alloc write
      return stepLowHpAudioWarning(state, feel, phase === 'combat' && hp > 0);
    };

    // 1) Low-HP 30%/34% hysteresis: 29% triggers 'low', 31% keeps latched, 29% suppressed, 34% resets, 29% re-triggers
    expect(evalStep(50)).toBe('none');
    expect(evalStep(29)).toBe('low');
    expect(evalStep(28)).toBe('none');
    expect(evalStep(31)).toBe('none');
    expect(state.wasLowHp).toBe(true);
    expect(evalStep(29)).toBe('none'); // jitter suppressed
    expect(evalStep(34)).toBe('none'); // >= 34% clears latch
    expect(state.wasLowHp).toBe(false);
    expect(evalStep(29)).toBe('low'); // re-armed cleanly

    // 2) Critical 18%/22% hysteresis: 15% -> 20% -> 15% suppressed; 15% -> 25% -> 15% suppresses 'low' & re-arms 'critical'
    expect(evalStep(15)).toBe('critical');
    expect(state.wasLowHp).toBe(true);
    expect(state.wasCritical).toBe(true);
    expect(evalStep(20)).toBe('none'); // inside [18%, 22%) critical hysteresis band
    expect(state.wasCritical).toBe(true);
    expect(evalStep(15)).toBe('none'); // critical bounce suppressed

    expect(evalStep(25)).toBe('none'); // >= 22% clears wasCritical, keeps wasLowHp latched -> NO spurious 'low'
    expect(state.wasCritical).toBe(false);
    expect(state.wasLowHp).toBe(true);
    expect(evalStep(15)).toBe('critical'); // re-triggers 'critical' cleanly
    expect(state.wasCritical).toBe(true);

    // 3) Direct drop from healthy to critical triggers 'critical' once & latches both flags
    expect(evalStep(80)).toBe('none');
    expect(state.wasLowHp).toBe(false);
    expect(state.wasCritical).toBe(false);
    expect(evalStep(12)).toBe('critical');
    expect(state.wasLowHp).toBe(true);
    expect(state.wasCritical).toBe(true);
    expect(evalStep(24)).toBe('none'); // stays latched on wasLowHp

    // 4) Non-combat phase / death clears both warning flags immediately
    expect(evalStep(10, 'shop')).toBe('none');
    expect(state.wasLowHp).toBe(false);
    expect(state.wasCritical).toBe(false);

    expect(evalStep(12, 'combat')).toBe('critical');
    expect(evalStep(0, 'combat')).toBe('none');
    expect(state.wasLowHp).toBe(false);
    expect(state.wasCritical).toBe(false);
  });

  it('renders low-HP lantern dim + 4-corner night-ink veil, respects reduced motion, renders dodge crescent & dash slipstream with 0 fillCircle and 0 CombatSim stateHash drift', () => {
    const scene = makeStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internal = renderer as unknown as {
      playerLanternGlow: { scaleX: number; alpha: number };
      lowHpVeilGraphics: {
        depth: number;
        visible: boolean;
        clearCount: number;
        lastFillColor: number;
        lastFillAlpha: number;
        fillColors: number[];
        ops: { fillTriangle: number; fillCircle: number; fillPath: number };
        resetCounters: () => void;
      };
      fxGraphics: {
        lineColors: number[];
        ops: {
          lineBetween: number;
          strokePath: number;
          fillPath: number;
          fillCircle: number;
        };
        resetCounters: () => void;
      };
      dodgeArcTimer: number;
      hurtRingTimer: number;
      playerCastPulse: number;
      trauma: number;
      activeSplatCount: number;
      activeAfterimageCount: number;
      lowHpVeilVisible: boolean;
      afterimagePool: Array<{
        sprite: { tint: number; alpha: number; visible: boolean };
        active: boolean;
        life: number;
        maxLife: number;
        startAlpha: number;
      }>;
    };

    expect(internal.lowHpVeilGraphics.depth).toBe(24.5);

    const sim = new CombatSim({
      seed: 'survival-feel-renderer',
      night: 2,
      startingWeapons: [],
    });
    const baseSnap = sim.getSnapshot();

    // 1) Full HP: lantern full brightness, corner veil hidden with 0 draw ops
    renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
    internal.lowHpVeilGraphics.resetCounters();
    renderer.render(baseSnap, 1 / 60, [], null);
    const fullGlowScale = internal.playerLanternGlow.scaleX;
    const fullGlowAlpha = internal.playerLanternGlow.alpha;
    expect(internal.lowHpVeilGraphics.visible).toBe(false);
    expect(internal.lowHpVeilGraphics.ops.fillTriangle).toBe(0);
    expect(internal.lowHpVeilGraphics.clearCount).toBe(0);

    // 2) Low HP (15 / 100): dimmed lantern halo, 4 night-ink corner triangles <= 0.18 alpha, zero danger-red strokes, zero fillCircle
    const lowSnap = {
      ...baseSnap,
      player: { ...baseSnap.player, hp: 15, maxHp: 100 },
    };
    internal.fxGraphics.resetCounters();
    internal.lowHpVeilGraphics.resetCounters();
    renderer.render(lowSnap, 1 / 60, [], null);

    expect(internal.playerLanternGlow.scaleX).toBeLessThan(fullGlowScale);
    expect(internal.playerLanternGlow.alpha).toBeLessThan(fullGlowAlpha);
    expect(internal.lowHpVeilGraphics.visible).toBe(true);
    expect(internal.lowHpVeilGraphics.ops.fillTriangle).toBe(4);
    expect(internal.lowHpVeilGraphics.ops.fillCircle).toBe(0);
    expect(internal.lowHpVeilGraphics.lastFillColor).toBe(0x1c1915);
    expect(internal.lowHpVeilGraphics.lastFillAlpha).toBeGreaterThan(0);
    expect(internal.lowHpVeilGraphics.lastFillAlpha).toBeLessThanOrEqual(0.18);
    expect(internal.lowHpVeilGraphics.fillColors).not.toContain(0xc8412d);
    // Foot ring uses warm lantern gold & ink, NEVER danger red 0xc8412d
    expect(internal.fxGraphics.lineColors).toContain(PALETTE.lanternWarm);
    expect(internal.fxGraphics.lineColors).not.toContain(0xc8412d);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);

    // 3) Reduced motion: lantern halo & corner veil remain strictly steady (zero flicker / redraw jitter)
    renderer.setReduceScreenMotion(true);
    renderer.render(lowSnap, 1 / 60, [], null);
    const steadyScale = internal.playerLanternGlow.scaleX;
    const steadyAlpha = internal.playerLanternGlow.alpha;
    const veilClearsBefore = internal.lowHpVeilGraphics.clearCount;
    for (let f = 0; f < 10; f++) {
      renderer.render(lowSnap, 1 / 60, [], null);
      expect(internal.playerLanternGlow.scaleX).toBeCloseTo(steadyScale, 6);
      expect(internal.playerLanternGlow.alpha).toBeCloseTo(steadyAlpha, 6);
    }
    expect(internal.lowHpVeilGraphics.clearCount).toBe(veilClearsBefore);
    // Changing severity (even if alpha stays clamped at 0.18 or changes cornerW/H) triggers dirty redraw
    const veryLowSnap = {
      ...baseSnap,
      player: { ...baseSnap.player, hp: 2, maxHp: 100 },
    };
    renderer.render(veryLowSnap, 1 / 60, [], null);
    expect(internal.lowHpVeilGraphics.clearCount).toBeGreaterThan(veilClearsBefore);

    // Invalid / zero scale dimensions safely hide the corner veil without throwing
    const origW = scene.scale.width;
    scene.scale.width = 0;
    renderer.render(veryLowSnap, 1 / 60, [], null);
    expect(internal.lowHpVeilGraphics.visible).toBe(false);
    scene.scale.width = Number.NaN;
    expect(() => renderer.render(veryLowSnap, 1 / 60, [], null)).not.toThrow();
    expect(internal.lowHpVeilGraphics.visible).toBe(false);
    scene.scale.width = origW;
    renderer.setReduceScreenMotion(false);

    // 4) Recovering HP to full (or leaving combat for shop) clears & hides corner veil cleanly
    renderer.render(baseSnap, 1 / 60, [], null);
    expect(internal.lowHpVeilGraphics.visible).toBe(false);
    expect(internal.lowHpVeilVisible).toBe(false);

    renderer.render(lowSnap, 1 / 60, [], null);
    expect(internal.lowHpVeilGraphics.visible).toBe(true);
    renderer.render({ ...lowSnap, phase: 'shop' }, 1 / 60, [], null);
    expect(internal.lowHpVeilGraphics.visible).toBe(false);

    // 5) "避锋" dodge event (even with damage numbers disabled): jade crescent arc + frost burst + afterimage, 0 trauma, 0 fillCircle, decays to 0
    renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
    renderer.setShowDamageNumbers(false);
    renderer.onSimEvents([
      {
        type: 'player_damaged',
        tick: 12,
        amount: 14,
        dodged: true,
        hpAfter: baseSnap.player.hp,
      },
    ]);
    expect(internal.dodgeArcTimer).toBeCloseTo(0.3, 5);
    expect(internal.hurtRingTimer).toBe(0);
    expect(internal.trauma).toBe(0);
    expect(internal.playerCastPulse).toBeGreaterThanOrEqual(0.52);
    expect(internal.activeSplatCount).toBe(5);
    expect(internal.activeAfterimageCount).toBe(1);
    expect(internal.afterimagePool[0].active).toBe(true);
    expect(internal.afterimagePool[0].startAlpha).toBeCloseTo(0.58, 5);
    expect(internal.afterimagePool[0].sprite.tint).toBe(ELEMENT_COLORS.frost);

    internal.fxGraphics.resetCounters();
    renderer.render(baseSnap, 1 / 60, [], null);
    // Pooled dodge afterimage preserves its 0.58 startAlpha * ratio during decay (never overwritten by default 0.52)
    const dodgeSlot = internal.afterimagePool[0];
    const dodgeRatio = dodgeSlot.life / dodgeSlot.maxLife;
    expect(dodgeSlot.sprite.tint).toBe(ELEMENT_COLORS.frost);
    expect(dodgeSlot.sprite.alpha).toBeCloseTo(0.58 * dodgeRatio, 4);
    expect(internal.fxGraphics.ops.strokePath).toBeGreaterThanOrEqual(3);
    expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(2);
    expect(internal.fxGraphics.lineColors).toContain(ELEMENT_COLORS.frost);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.fillPath).toBe(0);

    // Decays cleanly to 0 after ~0.35s, then normal dash reuses slot[0] with default walker tint & afterimageAlpha
    for (let f = 0; f < 24; f++) {
      renderer.render(baseSnap, 1 / 60, [], null);
    }
    expect(internal.dodgeArcTimer).toBe(0);
    expect(internal.activeAfterimageCount).toBe(0);
    expect(internal.afterimagePool[0].active).toBe(false);

    const reuseDashSnap = {
      ...baseSnap,
      player: {
        ...baseSnap.player,
        dashActiveTimer: 0.14,
        dashDirX: 1,
        dashDirY: 0,
      },
    };
    renderer.render(reuseDashSnap, 1 / 60, [], null);
    const reusedSlot = internal.afterimagePool[0];
    expect(reusedSlot.active).toBe(true);
    expect(reusedSlot.sprite.tint).toBe(PALETTE.inkBlack);
    expect(reusedSlot.startAlpha).toBeCloseTo(0.52, 5);
    const dashRatio = reusedSlot.life / reusedSlot.maxLife;
    expect(reusedSlot.sprite.alpha).toBeCloseTo(0.52 * dashRatio, 4);

    // 6) Dash invulnerability slipstream arcs on high quality (skipped on low), zero fillCircle
    const dashSnap = {
      ...baseSnap,
      player: {
        ...baseSnap.player,
        dashActiveTimer: 0.12,
        dashDirX: 1,
        dashDirY: 0,
      },
    };
    renderer.setGraphicsQuality('high');
    internal.fxGraphics.resetCounters();
    renderer.render(dashSnap, 1 / 60, [], null);
    const dashHighStrokes = internal.fxGraphics.ops.strokePath;
    const dashHighLines = internal.fxGraphics.ops.lineBetween;
    expect(dashHighStrokes).toBeGreaterThanOrEqual(2);
    expect(dashHighLines).toBeGreaterThanOrEqual(2);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);

    renderer.setGraphicsQuality('low');
    internal.fxGraphics.resetCounters();
    renderer.render(dashSnap, 1 / 60, [], null);
    expect(internal.fxGraphics.ops.strokePath).toBeLessThan(dashHighStrokes);
    expect(internal.fxGraphics.ops.lineBetween).toBeLessThan(dashHighLines);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);

    // 7) resetTransientVfx clears dodgeArcTimer and lowHpVeilGraphics cleanly
    renderer.setGraphicsQuality('high');
    renderer.onSimEvents([
      { type: 'player_damaged', tick: 50, amount: 10, dodged: true, hpAfter: 15 },
    ]);
    renderer.render(lowSnap, 1 / 60, [], null);
    expect(internal.dodgeArcTimer).toBeGreaterThan(0);
    expect(internal.lowHpVeilGraphics.visible).toBe(true);
    renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
    expect(internal.dodgeArcTimer).toBe(0);
    expect(internal.lowHpVeilGraphics.visible).toBe(false);
    expect(internal.lowHpVeilVisible).toBe(false);

    // 8) Pure presentation guarantee: zero CombatSim stateHash drift vs headless simulation
    const simWithRenderer = new CombatSim({
      seed: 'survival-hash-parity',
      night: 2,
      startingWeapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    });
    const simHeadless = new CombatSim({
      seed: 'survival-hash-parity',
      night: 2,
      startingWeapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    });
    for (let t = 0; t < 180; t++) {
      const input = {
        moveX: t < 90 ? 1 : -1,
        moveY: t % 30 < 15 ? 0.5 : -0.5,
        dash: t === 40 || t === 120,
      };
      simWithRenderer.step(input);
      simHeadless.step(input);
      const evs = simWithRenderer.events.drain();
      simHeadless.events.drain();
      renderer.onSimEvents(evs, simWithRenderer.getSnapshot().boss);
      renderer.render(simWithRenderer.getSnapshot(), 1 / 60, [], null);
    }
    expect(simWithRenderer.getStateHash()).toBe(simHeadless.getStateHash());

    renderer.destroy();
  });

  it('plays SynthAudio dodge chime exclusively on dodged:true, enforces 0.08s dodge & 6.0s heartbeat cooldowns, resets cleanly, and stays safe headless/muted', () => {
    interface OscLog {
      type: string;
      startTime: number;
      stopTime: number;
      freqs: number[];
      peakGain: number;
    }

    const assertFinite = (v: number, label: string): void => {
      if (!Number.isFinite(v)) {
        throw new TypeError(`Non-finite WebAudio value for ${label}: ${String(v)}`);
      }
    };

    const createFakeAudioContext = () => {
      const oscLogs: OscLog[] = [];
      let bufferSourceCount = 0;

      const makeParam = (onValue?: (v: number) => void) => {
        let curVal = 0;
        return {
          get value() {
            return curVal;
          },
          set value(v: number) {
            assertFinite(v, 'AudioParam.value');
            curVal = v;
            onValue?.(v);
          },
          setValueAtTime(v: number, t: number) {
            assertFinite(v, 'setValueAtTime.value');
            assertFinite(t, 'setValueAtTime.time');
            onValue?.(v);
          },
          linearRampToValueAtTime(v: number, t: number) {
            assertFinite(v, 'linearRampToValueAtTime.value');
            assertFinite(t, 'linearRampToValueAtTime.time');
            onValue?.(v);
          },
          exponentialRampToValueAtTime(v: number, t: number) {
            assertFinite(v, 'exponentialRampToValueAtTime.value');
            assertFinite(t, 'exponentialRampToValueAtTime.time');
            if (v <= 0) {
              throw new RangeError(`exponentialRampToValueAtTime requires v > 0, got ${v}`);
            }
            onValue?.(v);
          },
          setTargetAtTime(v: number, t: number, tc: number) {
            assertFinite(v, 'setTargetAtTime.value');
            assertFinite(t, 'setTargetAtTime.time');
            assertFinite(tc, 'setTargetAtTime.timeConstant');
            onValue?.(v);
          },
        };
      };

      const ctx = {
        currentTime: 10,
        state: 'running',
        sampleRate: 44100,
        destination: {},
        resume: () => Promise.resolve(),
        close: () => Promise.resolve(),
        createGain: () => {
          let peak = 0;
          return {
            _peak: () => peak,
            gain: makeParam((v) => {
              if (v > peak) peak = v;
            }),
            connect() {},
          };
        },
        createBiquadFilter: () => ({
          type: 'highpass',
          Q: makeParam(),
          frequency: makeParam(),
          connect() {},
        }),
        createBuffer: (_c: number, len: number) => ({
          getChannelData: () => new Float32Array(len),
        }),
        createBufferSource: () => {
          bufferSourceCount += 1;
          return {
            buffer: null,
            connect() {},
            start(t = 0, offset = 0, dur?: number) {
              assertFinite(t, 'BufferSource.start.time');
              assertFinite(offset, 'BufferSource.start.offset');
              if (dur !== undefined) assertFinite(dur, 'BufferSource.start.duration');
            },
            stop(t = 0) {
              assertFinite(t, 'BufferSource.stop.time');
            },
          };
        },
        createOscillator: () => {
          const entry: OscLog = {
            type: 'sine',
            startTime: 0,
            stopTime: 0,
            freqs: [],
            peakGain: 0,
          };
          oscLogs.push(entry);
          let connectedGain: { _peak?: () => number } | null = null;
          return {
            get type() {
              return entry.type;
            },
            set type(v: string) {
              entry.type = v;
            },
            frequency: makeParam((f) => entry.freqs.push(f)),
            connect(dest: { _peak?: () => number }) {
              if (dest && typeof dest._peak === 'function') {
                connectedGain = dest;
              }
            },
            start(t = 0) {
              assertFinite(t, 'Oscillator.start.time');
              entry.startTime = t;
            },
            stop(t = 0) {
              assertFinite(t, 'Oscillator.stop.time');
              entry.stopTime = t;
              if (connectedGain?._peak) {
                entry.peakGain = connectedGain._peak();
              }
            },
          };
        },
      };

      return {
        ctx,
        oscLogs,
        getBufferSourceCount: () => bufferSourceCount,
        clearLogs: () => {
          oscLogs.length = 0;
          bufferSourceCount = 0;
        },
      };
    };

    const gObj = globalThis as unknown as {
      AudioContext?: unknown;
      webkitAudioContext?: unknown;
    };
    const origAudioCtx = gObj.AudioContext;
    const origWebkitCtx = gObj.webkitAudioContext;

    try {
      // 1) Headless / missing AudioContext must be 100% safe without throwing
      delete gObj.AudioContext;
      delete gObj.webkitAudioContext;
      const headlessAudio = new SynthAudio();
      expect(() => {
        headlessAudio.playPlayerDodge();
        headlessAudio.playLowHpHeartbeat(false);
        headlessAudio.playLowHpHeartbeat(true);
        headlessAudio.handleEvents([
          { type: 'player_damaged', tick: 1, amount: 12, dodged: true, hpAfter: 80 },
        ]);
      }).not.toThrow();

      // 2) Mocked AudioContext verification
      const mock = createFakeAudioContext();
      gObj.AudioContext = function MockAudioContext() {
        return mock.ctx;
      };
      const audio = new SynthAudio();
      audio.unlock();

      // 2a) handleEvents dodged:true triggers playPlayerDodge ONLY (never playPlayerHurt)
      const dodgeSpy = vi.spyOn(audio, 'playPlayerDodge');
      const hurtSpy = vi.spyOn(audio, 'playPlayerHurt');
      mock.clearLogs();
      mock.ctx.currentTime = 10.0;
      audio.handleEvents([
        { type: 'player_damaged', tick: 1, amount: 16, dodged: true, hpAfter: 80 },
      ]);
      expect(dodgeSpy).toHaveBeenCalledTimes(1);
      expect(hurtSpy).toHaveBeenCalledTimes(0);
      expect(mock.getBufferSourceCount()).toBe(1);
      expect(mock.oscLogs.length).toBe(2);
      expect(mock.oscLogs.some((o) => o.freqs.includes(1046.5))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(1318.51))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(125))).toBe(false);

      // 2b) handleEvents dodged:false triggers playPlayerHurt ONLY (never playPlayerDodge)
      dodgeSpy.mockClear();
      hurtSpy.mockClear();
      mock.clearLogs();
      mock.ctx.currentTime = 11.0;
      audio.handleEvents([
        { type: 'player_damaged', tick: 2, amount: 16, dodged: false, hpAfter: 64 },
      ]);
      expect(dodgeSpy).toHaveBeenCalledTimes(0);
      expect(hurtSpy).toHaveBeenCalledTimes(1);
      expect(mock.oscLogs.some((o) => o.freqs.includes(125))).toBe(true);

      // 2c) 0.08s dodge rate limit + resetTransient reset
      mock.clearLogs();
      mock.ctx.currentTime = 12.0;
      audio.playPlayerDodge();
      expect(mock.oscLogs.length).toBe(2);

      mock.clearLogs();
      mock.ctx.currentTime = 12.04; // < 0.08s -> throttled
      audio.playPlayerDodge();
      expect(mock.oscLogs.length).toBe(0);

      mock.ctx.currentTime = 12.09; // >= 0.08s -> allowed
      audio.playPlayerDodge();
      expect(mock.oscLogs.length).toBe(2);

      // 2d) playLowHpHeartbeat: double-thump (92->52Hz & 84->48Hz), 6.0s cooldown, higher gain when critical, resetTransient clears cooldown
      mock.clearLogs();
      mock.ctx.currentTime = 20.0;
      audio.playLowHpHeartbeat(false);
      expect(mock.oscLogs.length).toBe(2);
      expect(mock.oscLogs[0].freqs).toEqual([92, 52]);
      expect(mock.oscLogs[1].freqs).toEqual([84, 48]);
      expect(mock.oscLogs[1].startTime - mock.oscLogs[0].startTime).toBeCloseTo(0.16, 3);
      const lowPeak = mock.oscLogs[0].peakGain;
      expect(lowPeak).toBeCloseTo(0.19, 3);

      // Blocked within 6.0s cooldown
      mock.clearLogs();
      mock.ctx.currentTime = 22.0;
      audio.playLowHpHeartbeat(true);
      mock.ctx.currentTime = 25.9;
      audio.playLowHpHeartbeat(true);
      expect(mock.oscLogs.length).toBe(0);

      // Allowed after 6.0s with elevated critical gain
      mock.ctx.currentTime = 26.1;
      audio.playLowHpHeartbeat(true);
      expect(mock.oscLogs.length).toBe(2);
      expect(mock.oscLogs[0].peakGain).toBeCloseTo(0.24, 3);
      expect(mock.oscLogs[0].peakGain).toBeGreaterThan(lowPeak);

      // resetTransient resets both cooldown timers immediately
      audio.resetTransient();
      mock.clearLogs();
      mock.ctx.currentTime = 26.2;
      audio.playLowHpHeartbeat(false);
      expect(mock.oscLogs.length).toBe(2);
      mock.clearLogs();
      audio.playPlayerDodge();
      expect(mock.oscLogs.length).toBe(2);

      // 2e) Same-tick mixed [{ dodged: true }, { dodged: false }] triggers BOTH dodge & hurt cues
      dodgeSpy.mockClear();
      hurtSpy.mockClear();
      mock.clearLogs();
      mock.ctx.currentTime = 30.0;
      audio.handleEvents([
        { type: 'player_damaged', tick: 10, amount: 12, dodged: true, hpAfter: 60 },
        { type: 'player_damaged', tick: 10, amount: 12, dodged: false, hpAfter: 48 },
      ]);
      expect(dodgeSpy).toHaveBeenCalledTimes(1);
      expect(hurtSpy).toHaveBeenCalledTimes(1);
      expect(mock.oscLogs.some((o) => o.freqs.includes(1046.5))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(125))).toBe(true);

      // 2f) AudioContext currentTime rewind does NOT deadlock dodge or heartbeat cooldowns
      mock.clearLogs();
      mock.ctx.currentTime = 33.0; // >= 6.0s after 26.2 so both dodge & heartbeat fire
      audio.playPlayerDodge();
      audio.playLowHpHeartbeat(false);
      expect(mock.oscLogs.length).toBe(4);

      mock.clearLogs();
      mock.ctx.currentTime = 5.0; // rewound earlier than 33.0 -> must NOT deadlock
      audio.playPlayerDodge();
      audio.playLowHpHeartbeat(true);
      expect(mock.oscLogs.length).toBe(4);

      // 2g) Non-finite ctx.currentTime (NaN) safely no-ops without throwing
      mock.clearLogs();
      mock.ctx.currentTime = Number.NaN;
      expect(() => {
        audio.playPlayerDodge();
        audio.playLowHpHeartbeat(true);
      }).not.toThrow();
      expect(mock.oscLogs.length).toBe(0);
      mock.ctx.currentTime = 35.0;

      // 2h) Muted produces zero oscillators
      audio.setMuted(true);
      mock.clearLogs();
      mock.ctx.currentTime = 40.0;
      audio.playPlayerDodge();
      audio.playLowHpHeartbeat(true);
      expect(mock.oscLogs.length).toBe(0);

      // 2i) destroy() resets lastDodgeAt & lastLowHpBeatAt back to -1
      audio.setMuted(false);
      mock.ctx.currentTime = 42.0;
      audio.playPlayerDodge();
      audio.playLowHpHeartbeat(false);
      const audioTimers = audio as unknown as {
        lastDodgeAt: number;
        lastLowHpBeatAt: number;
      };
      expect(audioTimers.lastDodgeAt).toBe(42.0);
      expect(audioTimers.lastLowHpBeatAt).toBe(42.0);
      audio.destroy();
      expect(audioTimers.lastDodgeAt).toBe(-1);
      expect(audioTimers.lastLowHpBeatAt).toBe(-1);
    } finally {
      if (origAudioCtx === undefined) {
        delete gObj.AudioContext;
      } else {
        gObj.AudioContext = origAudioCtx;
      }
      if (origWebkitCtx === undefined) {
        delete gObj.webkitAudioContext;
      } else {
        gObj.webkitAudioContext = origWebkitCtx;
      }
    }
  });
});
