import { describe, expect, it, vi } from 'vitest';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';
import {
  ELEMENT_COLORS,
  PALETTE,
  type FusionType,
  type ScoreBreakdown,
} from '../src/sim/contracts';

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

import {
  ArenaRenderer,
  resolveCastBurstVisualSpec,
} from '../src/render/ArenaRenderer';

function makeStubScene() {
  const makeGraphics = () => {
    const g = {
      depth: 0,
      visible: true,
      ops: { lineBetween: 0, strokePath: 0, fillPath: 0, arc: 0, strokeCircle: 0, fillCircle: 0 },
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
        return this;
      },
      fillStyle() {
        return this;
      },
      lineStyle() {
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
    visible: true,
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
    setScale() {
      return this;
    },
    setAlpha() {
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setDisplaySize() {
      return this;
    },
    setTint() {
      return this;
    },
    setTintFill() {
      return this;
    },
    clearTint() {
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
    setRotation() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setTexture() {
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

function makeBreakdown(
  overrides: Partial<ScoreBreakdown>,
): ScoreBreakdown {
  return {
    handType: 'two_pair',
    playedCardIds: [],
    scoringCardIds: [],
    primaryElement: 'ember',
    fusionType: null,
    baseChips: 30,
    baseMult: 3,
    steps: [],
    finalChips: 45,
    finalMult: 5,
    finalScore: 225,
    retriggerCount: 0,
    shatteredCardIds: [],
    returnedCardIds: [],
    bonusDrawCount: 0,
    inkDropDelta: 0,
    ...overrides,
  };
}

describe('Arena-center 5-archetype Canvas spell_cast burst effects', () => {
  it('resolves distinct visual archetypes, §7-safe colors, fusion dual tones & monotonic handTier scaling', () => {
    const thunder = resolveCastBurstVisualSpec(
      makeBreakdown({ primaryElement: 'thunder', handType: 'straight' }),
    );
    const frost = resolveCastBurstVisualSpec(
      makeBreakdown({ primaryElement: 'frost', handType: 'flush' }),
    );
    const shadow = resolveCastBurstVisualSpec(
      makeBreakdown({ primaryElement: 'shadow', handType: 'full_house' }),
    );
    const ember = resolveCastBurstVisualSpec(
      makeBreakdown({ primaryElement: 'ember', handType: 'two_pair' }),
    );

    expect(thunder.kind).toBe('thunder');
    expect(thunder.primaryColor).toBe(ELEMENT_COLORS.thunder);
    expect(thunder.handTier).toBe(3);

    expect(frost.kind).toBe('frost');
    expect(frost.primaryColor).toBe(ELEMENT_COLORS.frost);
    expect(frost.handTier).toBe(3);

    expect(shadow.kind).toBe('shadow');
    expect(shadow.primaryColor).toBe(ELEMENT_COLORS.shadow);
    expect(shadow.handTier).toBe(4);

    // ART_UI_DIRECTION §7 guard: Ember outer stroke MUST use warm lantern gold (never danger red 0xc8412d)
    expect(ember.kind).toBe('ember');
    expect(ember.primaryColor).toBe(PALETTE.lanternWarm);
    expect(ember.primaryColor).not.toBe(0xc8412d);
    expect(ember.handTier).toBe(2);

    // Monotonic hand-tier radius & duration scaling
    const pairSpec = resolveCastBurstVisualSpec(
      makeBreakdown({ primaryElement: 'thunder', handType: 'pair' }),
    );
    expect(pairSpec.maxRadius).toBeLessThan(ember.maxRadius);
    expect(ember.maxRadius).toBeLessThan(thunder.maxRadius);
    expect(thunder.maxRadius).toBeLessThan(shadow.maxRadius);
    expect(pairSpec.duration).toBeLessThan(shadow.duration);

    // All 6 Fusion types resolve to 'fusion' with twin distinct element colors & +20px scale bonus
    const allFusions: FusionType[] = [
      'ember_frost',
      'ember_thunder',
      'ember_shadow',
      'frost_thunder',
      'frost_shadow',
      'thunder_shadow',
    ];
    for (const ft of allFusions) {
      const fSpec = resolveCastBurstVisualSpec(
        makeBreakdown({ primaryElement: 'ember', fusionType: ft, handType: 'two_pair' }),
      );
      expect(fSpec.kind).toBe('fusion');
      expect(fSpec.isFusion).toBe(true);
      expect(fSpec.primaryColor).not.toBe(fSpec.secondaryColor);
      expect(fSpec.maxRadius).toBe(ember.maxRadius + 20);
    }
  });

  it('spawns, draws distinct geometry, decays to 0, and resets pooled castBursts across all 5 archetypes', () => {
    const scene = makeStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internal = renderer as unknown as {
      activeCastBurstCount: number;
      castBursts: Array<{ active: boolean; kind: string; life: number }>;
      fxGraphics: {
        ops: {
          lineBetween: number;
          strokePath: number;
          fillPath: number;
          arc: number;
          strokeCircle: number;
          fillCircle: number;
        };
      };
    };

    const sim = new CombatSim({
      seed: 'cast-burst-visual-test',
      night: 3,
      startingWeapons: [],
    });
    const snap = sim.getSnapshot();

    const cases: Array<{ breakdown: ScoreBreakdown; expectedKind: string }> = [
      {
        breakdown: makeBreakdown({ primaryElement: 'thunder', handType: 'straight' }),
        expectedKind: 'thunder',
      },
      {
        breakdown: makeBreakdown({ primaryElement: 'frost', handType: 'flush' }),
        expectedKind: 'frost',
      },
      {
        breakdown: makeBreakdown({ primaryElement: 'shadow', handType: 'full_house' }),
        expectedKind: 'shadow',
      },
      {
        breakdown: makeBreakdown({ primaryElement: 'ember', handType: 'two_pair' }),
        expectedKind: 'ember',
      },
      {
        breakdown: makeBreakdown({
          primaryElement: 'ember',
          fusionType: 'ember_frost',
          handType: 'two_pair',
        }),
        expectedKind: 'fusion',
      },
    ];

    for (const c of cases) {
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      expect(internal.activeCastBurstCount).toBe(0);

      renderer.onSimEvents([
        { type: 'spell_cast', tick: 42, breakdown: c.breakdown },
      ]);
      expect(internal.activeCastBurstCount).toBe(1);
      expect(internal.castBursts.some((b) => b.active && b.kind === c.expectedKind)).toBe(true);

      const beforeOps =
        internal.fxGraphics.ops.lineBetween +
        internal.fxGraphics.ops.strokePath +
        internal.fxGraphics.ops.arc;
      renderer.render(snap, 1 / 60, [], null);
      const afterOps =
        internal.fxGraphics.ops.lineBetween +
        internal.fxGraphics.ops.strokePath +
        internal.fxGraphics.ops.arc;
      expect(afterOps).toBeGreaterThan(beforeOps + 6);

      // Decay cleanly to 0 after max duration (~0.80s)
      for (let f = 0; f < 55; f++) {
        renderer.render(snap, 1 / 60, [], null);
      }
      expect(internal.activeCastBurstCount).toBe(0);
    }

    renderer.destroy();
  });
});
