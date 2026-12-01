import { describe, expect, it, vi } from 'vitest';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';
import {
  ELEMENT_COLORS,
  PALETTE,
  type FusionType,
  type HandType,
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

import { SynthAudio } from '../src/audio';
import {
  ArenaRenderer,
  resolveActiveCastKeystone,
  resolveCastBurstVisualSpec,
  resolveCastImpactFeel,
  resolveCastSynergyLevel,
  type CastKeystoneKind,
} from '../src/render/ArenaRenderer';

function makeStubScene() {
  const makeGraphics = () => {
    const g = {
      depth: 0,
      visible: true,
      lineColors: [] as number[],
      ops: {
        lineBetween: 0,
        strokePath: 0,
        fillPath: 0,
        arc: 0,
        strokeCircle: 0,
        fillCircle: 0,
        fillTriangle: 0,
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
        return this;
      },
      fillStyle() {
        return this;
      },
      lineStyle(_w?: number, color?: number) {
        if (typeof color === 'number') {
          this.lineColors.push(color);
        }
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

  const makeImage = (key = 'default') => ({
    x: 800,
    y: 600,
    visible: true,
    texture: { key },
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
    setTexture(k = 'default') {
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
      image: (_x?: number, _y?: number, key?: string) => makeImage(key),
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

  it('scales high_card dry tier 0 monotonically below pair, two_pair, straight/flush, full_house & fusion', () => {
    const highCardBd = makeBreakdown({
      handType: 'high_card',
      primaryElement: 'ember',
      finalScore: 28,
      steps: [],
    });
    const pairBd = makeBreakdown({
      handType: 'pair',
      primaryElement: 'ember',
      finalScore: 80,
      steps: [],
    });
    const twoPairBd = makeBreakdown({
      handType: 'two_pair',
      primaryElement: 'ember',
      finalScore: 225,
      steps: [],
    });
    const straightBd = makeBreakdown({
      handType: 'straight',
      primaryElement: 'thunder',
      finalScore: 480,
      steps: [],
    });
    const flushBd = makeBreakdown({
      handType: 'flush',
      primaryElement: 'frost',
      finalScore: 520,
      steps: [],
    });
    const fullHouseBd = makeBreakdown({
      handType: 'full_house',
      primaryElement: 'shadow',
      finalScore: 1120,
      steps: [],
    });
    const fusionBd = makeBreakdown({
      handType: 'straight',
      primaryElement: 'ember',
      fusionType: 'ember_thunder',
      finalScore: 1860,
      steps: [],
    });

    const highSpec = resolveCastBurstVisualSpec(highCardBd);
    const pairSpec = resolveCastBurstVisualSpec(pairBd);
    const twoPairSpec = resolveCastBurstVisualSpec(twoPairBd);
    const straightSpec = resolveCastBurstVisualSpec(straightBd);
    const flushSpec = resolveCastBurstVisualSpec(flushBd);
    const fullSpec = resolveCastBurstVisualSpec(fullHouseBd);
    const fusionSpec = resolveCastBurstVisualSpec(fusionBd);

    expect(highSpec.handTier).toBe(0);
    expect(highSpec.synergyLevel).toBe(0);
    expect(highSpec.maxRadius).toBe(54);
    expect(highSpec.duration).toBe(0.34);
    expect(highSpec.maxRadius).toBeLessThan(pairSpec.maxRadius);
    expect(highSpec.duration).toBeLessThan(pairSpec.duration);
    expect(pairSpec.maxRadius).toBe(92);
    expect(twoPairSpec.maxRadius).toBe(124);
    expect(straightSpec.maxRadius).toBe(152);
    expect(flushSpec.maxRadius).toBe(152);
    expect(fullSpec.maxRadius).toBe(178);
    expect(fusionSpec.maxRadius).toBe(172);

    const highFeel = resolveCastImpactFeel(highCardBd);
    const pairFeel = resolveCastImpactFeel(pairBd);
    const twoPairFeel = resolveCastImpactFeel(twoPairBd);
    const straightFeel = resolveCastImpactFeel(straightBd);
    const flushFeel = resolveCastImpactFeel(flushBd);
    const fullFeel = resolveCastImpactFeel(fullHouseBd);
    const fusionFeel = resolveCastImpactFeel(fusionBd);

    expect(highFeel.handTier).toBe(0);
    expect(highFeel.hitstopSec).toBe(0);
    expect(highFeel.heavyHitstop).toBe(false);
    expect(highFeel.trauma).toBe(0.05);
    expect(highFeel.cameraKick).toBe(0.8);
    expect(highFeel.playerPulse).toBe(0.42);
    expect(highFeel.splatCount).toBe(3);

    // Strictly monotonic progression from dry high_card up through Tier 4 & high-tier Fusion
    expect(highFeel.trauma).toBeLessThan(pairFeel.trauma);
    expect(pairFeel.trauma).toBeLessThan(twoPairFeel.trauma);
    expect(twoPairFeel.trauma).toBeLessThan(straightFeel.trauma);
    expect(straightFeel.trauma).toBe(flushFeel.trauma);
    expect(straightFeel.trauma).toBeLessThan(fullFeel.trauma);
    expect(fullFeel.trauma).toBeLessThan(fusionFeel.trauma);

    expect(highFeel.cameraKick).toBeLessThan(pairFeel.cameraKick);
    expect(pairFeel.cameraKick).toBeLessThan(twoPairFeel.cameraKick);
    expect(twoPairFeel.cameraKick).toBeLessThan(straightFeel.cameraKick);
    expect(straightFeel.cameraKick).toBeLessThan(fullFeel.cameraKick);
    expect(fullFeel.cameraKick).toBeLessThan(fusionFeel.cameraKick);

    expect(highFeel.splatCount).toBeLessThan(pairFeel.splatCount);
    expect(pairFeel.splatCount).toBeLessThan(twoPairFeel.splatCount);
    expect(twoPairFeel.splatCount).toBeLessThan(straightFeel.splatCount);
    expect(straightFeel.splatCount).toBeLessThan(fullFeel.splatCount);

    expect(highFeel.hitstopSec).toBeLessThan(pairFeel.hitstopSec);
    expect(pairFeel.hitstopSec).toBeLessThan(twoPairFeel.hitstopSec);
    expect(twoPairFeel.hitstopSec).toBeLessThan(straightFeel.hitstopSec);
    expect(straightFeel.hitstopSec).toBeLessThan(fullFeel.hitstopSec);
    expect(fullFeel.hitstopSec).toBeLessThan(fusionFeel.hitstopSec);
    expect(fullFeel.heavyHitstop).toBe(true);
    expect(fusionFeel.heavyHitstop).toBe(true);
  });

  it('classifies resolveCastSynergyLevel across tiers 0/1/2 with empty steps, wicks, sect, xMult, retrigger & high_card cap', () => {
    const wickStep = (id: string, xMult?: number) => ({
      sourceType: 'wick' as const,
      sourceId: id,
      label: id,
      multDelta: xMult ? undefined : 4,
      xMult,
      chipsAfter: 40,
      multAfter: 6,
    });
    const sectStep = (id: string, xMult?: number) => ({
      sourceType: 'sect' as const,
      sourceId: id,
      label: id,
      multDelta: 3,
      xMult,
      chipsAfter: 50,
      multAfter: 8,
    });

    // Missing / empty steps defensively yield 0 on pair / high_card
    expect(
      resolveCastSynergyLevel({ handType: 'high_card', fusionType: null }),
    ).toBe(0);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({ handType: 'pair', steps: [], finalScore: 55 }),
      ),
    ).toBe(0);

    // Synergy 1: single wick, single sect, or tier 3 hand without extra triggers
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({ handType: 'pair', steps: [wickStep('w1')] }),
      ),
    ).toBe(1);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({ handType: 'two_pair', steps: [sectStep('s1')] }),
      ),
    ).toBe(1);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({ handType: 'straight', steps: [] }),
      ),
    ).toBe(1);

    // Synergy 2: 3 wicks, sect + 2 wicks, 2x xMult, retrigger, Tier 4, or Fusion
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'pair',
          steps: [wickStep('w1'), wickStep('w2'), wickStep('w3')],
        }),
      ),
    ).toBe(2);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'pair',
          steps: [sectStep('s1'), wickStep('w1'), wickStep('w2')],
        }),
      ),
    ).toBe(2);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'two_pair',
          steps: [wickStep('w1', 1.5), sectStep('s1', 2.0)],
        }),
      ),
    ).toBe(2);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'pair',
          steps: [],
          retriggerCount: 1,
        }),
      ),
    ).toBe(2);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({ handType: 'full_house', steps: [] }),
      ),
    ).toBe(2);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'two_pair',
          fusionType: 'frost_shadow',
          steps: [],
        }),
      ),
    ).toBe(2);

    // High-card cap protection: never reaches synergy 2 even with 3 wicks + xMult + retrigger!
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'high_card',
          fusionType: null,
          finalScore: 120,
          retriggerCount: 2,
          steps: [
            wickStep('w1', 2),
            wickStep('w2', 2),
            wickStep('w3', 2),
          ],
        }),
      ),
    ).toBe(0);
    expect(
      resolveCastSynergyLevel(
        makeBreakdown({
          handType: 'high_card',
          fusionType: null,
          finalScore: 220,
          retriggerCount: 2,
          steps: [
            wickStep('w1', 2),
            wickStep('w2', 2),
            wickStep('w3', 2),
          ],
        }),
      ),
    ).toBe(1);
  });

  it('renders restrained dry-ink ring on high_card with 0 hitstop & 0 fillCircle, resonance diamonds on high-tier/synergy, and respects reduced motion', () => {
    const scene = makeStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internal = renderer as unknown as {
      hitstopTimer: number;
      trauma: number;
      camKickX: number;
      camKickY: number;
      playerCastPulse: number;
      activeSplatCount: number;
      castBurstCursor: number;
      fxGraphics: {
        ops: {
          lineBetween: number;
          strokePath: number;
          fillPath: number;
          arc: number;
          strokeCircle: number;
          fillCircle: number;
          fillTriangle: number;
        };
      };
    };

    const sim = new CombatSim({
      seed: 'cast-feel-dry-vs-climax',
      night: 3,
      startingWeapons: [],
    });
    const snap = sim.getSnapshot();

    // 1) Dry high_card: 0 hitstop, restrained thin ink ring + 4 wisps, 0 fillCircle, 0 fillTriangle wash
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    renderer.onSimEvents([
      {
        type: 'spell_cast',
        tick: 10,
        breakdown: makeBreakdown({
          handType: 'high_card',
          primaryElement: 'ember',
          finalScore: 24,
          steps: [],
        }),
      },
    ]);
    expect(internal.hitstopTimer).toBe(0);
    expect(internal.trauma).toBeCloseTo(0.05, 5);
    expect(internal.playerCastPulse).toBeCloseTo(0.42, 5);
    expect(internal.activeSplatCount).toBe(3);

    const beforeDry = { ...internal.fxGraphics.ops };
    renderer.render(snap, 1 / 60, [], null);
    const dryStrokeDelta = internal.fxGraphics.ops.strokePath - beforeDry.strokePath;
    const dryLineDelta = internal.fxGraphics.ops.lineBetween - beforeDry.lineBetween;
    const dryFillCircleDelta = internal.fxGraphics.ops.fillCircle - beforeDry.fillCircle;
    const dryFillPathDelta = internal.fxGraphics.ops.fillPath - beforeDry.fillPath;
    const dryFillTriDelta = internal.fxGraphics.ops.fillTriangle - beforeDry.fillTriangle;

    expect(dryStrokeDelta).toBe(2); // outer pale ink ring + inner muted element ring
    expect(dryLineDelta).toBe(4); // 4 short dry-brush wisps
    expect(dryFillCircleDelta).toBe(0);
    expect(dryFillPathDelta).toBe(0);
    expect(dryFillTriDelta).toBe(0);

    // 2) High-tier / synergy 2 climax: triggers hitstop, resonance rings + 4 diamond stars (0 fillCircle!)
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    renderer.setGraphicsQuality('high');
    const climaxBreakdown = makeBreakdown({
      handType: 'full_house',
      primaryElement: 'shadow',
      fusionType: 'frost_shadow',
      finalScore: 2400,
      retriggerCount: 1,
      steps: [],
    });
    renderer.onSimEvents([
      { type: 'spell_cast', tick: 20, breakdown: climaxBreakdown },
    ]);
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.06);
    expect(internal.trauma).toBeGreaterThanOrEqual(0.42);
    expect(Math.hypot(internal.camKickX, internal.camKickY)).toBeGreaterThanOrEqual(5.5);

    const beforeHigh = { ...internal.fxGraphics.ops };
    renderer.render(snap, 1 / 60, [], null);
    const highStrokeDelta = internal.fxGraphics.ops.strokePath - beforeHigh.strokePath;
    const highTriDelta = internal.fxGraphics.ops.fillTriangle - beforeHigh.fillTriangle;
    expect(internal.fxGraphics.ops.fillCircle - beforeHigh.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.fillPath - beforeHigh.fillPath).toBe(0);

    // Low graphics quality skips resonance ring & diamond stars while preserving zero fillCircle
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    renderer.setGraphicsQuality('low');
    renderer.onSimEvents([
      { type: 'spell_cast', tick: 21, breakdown: climaxBreakdown },
    ]);
    const beforeLow = { ...internal.fxGraphics.ops };
    renderer.render(snap, 1 / 60, [], null);
    const lowStrokeDelta = internal.fxGraphics.ops.strokePath - beforeLow.strokePath;
    const lowTriDelta = internal.fxGraphics.ops.fillTriangle - beforeLow.fillTriangle;
    expect(internal.fxGraphics.ops.fillCircle - beforeLow.fillCircle).toBe(0);
    expect(lowStrokeDelta).toBeLessThan(highStrokeDelta);
    expect(lowTriDelta).toBeLessThan(highTriDelta);

    // 3) Accessibility guards: reduceScreenMotion = true OR screenShakeScale = 0 -> 0 trauma, 0 hitstop, 0 kick
    renderer.setGraphicsQuality('high');
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    renderer.setReduceScreenMotion(true);
    renderer.onSimEvents([
      { type: 'spell_cast', tick: 30, breakdown: climaxBreakdown },
    ]);
    expect(internal.hitstopTimer).toBe(0);
    expect(internal.trauma).toBe(0);
    expect(internal.camKickX).toBe(0);
    expect(internal.camKickY).toBe(0);

    renderer.setReduceScreenMotion(false);
    renderer.setShakeScale(0);
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    expect(internal.castBurstCursor).toBe(0);
    renderer.onSimEvents([
      { type: 'spell_cast', tick: 31, breakdown: climaxBreakdown },
    ]);
    expect(internal.hitstopTimer).toBe(0);
    expect(internal.trauma).toBe(0);
    expect(internal.camKickX).toBe(0);
    expect(internal.camKickY).toBe(0);
    expect(internal.castBurstCursor).toBeGreaterThan(0);

    // resetTransientVfx resets castBurstCursor back to 0 for deterministic cross-run/replay phase
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    expect(internal.castBurstCursor).toBe(0);

    // 4) Runtime malformed fusionType (undefined / unknown string / prototype key) & unknown handType never throw
    const malformedCases: Array<Partial<ScoreBreakdown>> = [
      { fusionType: undefined as unknown as null, handType: 'high_card' },
      { fusionType: 'bogus_fusion' as unknown as FusionType, handType: 'two_pair' },
      { fusionType: 'toString' as unknown as FusionType, handType: 'pair' },
      { handType: 'mystery_hand' as unknown as HandType, fusionType: null },
    ];
    for (const bad of malformedCases) {
      const bd = makeBreakdown(bad);
      expect(() => resolveCastSynergyLevel(bd)).not.toThrow();
      const spec = resolveCastBurstVisualSpec(bd);
      expect(spec.isFusion).toBe(false);
      expect(Number.isFinite(spec.maxRadius)).toBe(true);
      expect(Number.isFinite(spec.duration)).toBe(true);
      const feel = resolveCastImpactFeel(bd);
      expect(Number.isFinite(feel.trauma)).toBe(true);
      expect(Number.isFinite(feel.cameraKick)).toBe(true);
      expect(() =>
        renderer.onSimEvents([{ type: 'spell_cast', tick: 32, breakdown: bd }]),
      ).not.toThrow();
    }

    renderer.destroy();
  });

  it('differentiates SynthAudio dry high_card vs made-hand step highlights, 5 archetype climaxes, impact scale, throttling, NaN defense & muted/headless safety', () => {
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
              throw new RangeError(`exponentialRampToValueAtTime requires positive value, got ${v}`);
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
          const node = {
            _peak: () => peak,
            gain: makeParam((v) => {
              if (v > peak) peak = v;
            }),
            connect() {},
          };
          return node;
        },
        createBiquadFilter: () => ({
          type: 'lowpass',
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
          const osc = {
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
          return osc;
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
        headlessAudio.playScoreStep(0, { muted: true });
        headlessAudio.playScoreStep(2, { isWickOrSect: true, isXMult: true });
        headlessAudio.playScoreBurst(25, false, {
          handType: 'high_card',
          primaryElement: 'ember',
          synergyLevel: 0,
        });
        headlessAudio.playSpellCast(
          makeBreakdown({ handType: 'high_card', finalScore: 20 }),
        );
      }).not.toThrow();

      // 2) Mocked AudioContext verification (strict Chromium-like finite WebAudio validation)
      const mock = createFakeAudioContext();
      gObj.AudioContext = function MockAudioContext() {
        return mock.ctx;
      };
      const audio = new SynthAudio();
      audio.unlock();
      const audioInternal = audio as unknown as { voiceEndTimes: number[] };

      // 2a) playScoreBurst: dry high_card plays short weak flick (1 osc, <= 0.12s, NO bronze gong partials) & reserves voice
      mock.clearLogs();
      audioInternal.voiceEndTimes.length = 0;
      audio.playScoreBurst(32, false, {
        handType: 'high_card',
        primaryElement: 'ember',
        synergyLevel: 0,
      });
      expect(mock.oscLogs.length).toBe(1);
      expect(mock.oscLogs[0].freqs).toEqual([185, 110]);
      expect(mock.oscLogs[0].stopTime - mock.oscLogs[0].startTime).toBeLessThanOrEqual(0.125);
      expect(mock.oscLogs.some((o) => o.freqs.includes(293.66))).toBe(false);
      expect(audioInternal.voiceEndTimes.length).toBe(1);

      // Compare against made hand climax (straight/thunder -> sub + gong partials + archetype accent)
      mock.clearLogs();
      audio.playScoreBurst(640, false, {
        handType: 'straight',
        primaryElement: 'thunder',
        synergyLevel: 1,
      });
      const madeBurstOscCount = mock.oscLogs.length;
      expect(madeBurstOscCount).toBeGreaterThanOrEqual(5);
      expect(mock.oscLogs.some((o) => o.freqs.includes(293.66))).toBe(true);
      expect(
        mock.oscLogs.some(
          (o) => o.freqs.includes(880) && o.freqs.includes(1174.66),
        ),
      ).toBe(true);

      // 2b) playScoreStep: muted dry tap vs normal pentatonic vs wick/sect vs xMult octave highlight + rate-limit throttling
      mock.clearLogs();
      mock.ctx.currentTime = 11.0;
      audio.playScoreStep(2, { muted: true });
      expect(mock.oscLogs.length).toBe(1);
      expect(mock.oscLogs[0].freqs).toEqual([220, 155]);
      expect(mock.oscLogs[0].stopTime - mock.oscLogs[0].startTime).toBeLessThanOrEqual(0.08);

      // Compressed rapid calls (< 0.032s normal, < 0.024s xMult) are throttled cleanly
      mock.clearLogs();
      mock.ctx.currentTime = 11.01;
      audio.playScoreStep(2);
      expect(mock.oscLogs.length).toBe(0);

      // xMult step unlocks earlier at +0.026s (>= 0.024s minGap)
      mock.ctx.currentTime = 11.026;
      audio.playScoreStep(2, { isXMult: true });
      expect(mock.oscLogs.length).toBe(2);
      const xMultDingGain = mock.oscLogs[1].peakGain;
      expect(mock.oscLogs[1].freqs[0]).toBeCloseTo(739.99 * 2, 1);

      // Normal step allowed at >= +0.05s spacing
      mock.clearLogs();
      mock.ctx.currentTime = 11.1;
      audio.playScoreStep(2);
      expect(mock.oscLogs.length).toBe(1);
      expect(mock.oscLogs[0].freqs[0]).toBeCloseTo(739.99, 2);

      mock.clearLogs();
      mock.ctx.currentTime = 11.15;
      audio.playScoreStep(2, { isWickOrSect: true });
      expect(mock.oscLogs.length).toBe(2);
      expect(mock.oscLogs[1].freqs[0]).toBeCloseTo(739.99 * 2, 1);
      const wickDingGain = mock.oscLogs[1].peakGain;
      expect(xMultDingGain).toBeGreaterThan(wickDingGain);

      // 2c) All 5 archetype climaxes emit distinct signature frequency accents
      // Frost: 1318.51Hz + 1760Hz crystalline chimes
      mock.clearLogs();
      mock.ctx.currentTime = 12.0;
      audio.playScoreBurst(520, false, {
        handType: 'flush',
        primaryElement: 'frost',
        synergyLevel: 1,
      });
      expect(mock.oscLogs.some((o) => o.freqs.includes(1318.51))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(1760))).toBe(true);

      // Shadow: 220 -> 110Hz descending blade hum
      mock.clearLogs();
      mock.ctx.currentTime = 13.0;
      audio.playScoreBurst(880, false, {
        handType: 'full_house',
        primaryElement: 'shadow',
        synergyLevel: 2,
      });
      expect(
        mock.oscLogs.some((o) => o.freqs.includes(220) && o.freqs.includes(110)),
      ).toBe(true);

      // Ember: 196 -> 98Hz warm drum + 440Hz golden fifth
      mock.clearLogs();
      mock.ctx.currentTime = 14.0;
      audio.playScoreBurst(420, false, {
        handType: 'two_pair',
        primaryElement: 'ember',
        synergyLevel: 1,
      });
      expect(
        mock.oscLogs.some((o) => o.freqs.includes(196) && o.freqs.includes(98)),
      ).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(440))).toBe(true);

      // Fusion: staggered twin-lotus 882Hz (+0.014s detuned vs 880Hz gong) + 1174.66Hz harmonic bells
      mock.clearLogs();
      mock.ctx.currentTime = 15.0;
      audio.playScoreBurst(1400, true, {
        handType: 'two_pair',
        primaryElement: 'ember',
        synergyLevel: 2,
      });
      const fusionDetunedBell = mock.oscLogs.find(
        (o) => o.type === 'sine' && o.freqs.includes(882),
      );
      expect(fusionDetunedBell).toBeDefined();
      expect(fusionDetunedBell!.startTime).toBeCloseTo(15.014, 3);
      expect(
        mock.oscLogs.some((o) => o.type === 'sine' && o.freqs.includes(1174.66)),
      ).toBe(true);

      // 2d) NaN / Infinity / malformed input resilience under strict finite WebAudio checks
      mock.clearLogs();
      mock.ctx.currentTime = 16.0;
      expect(() => {
        audio.playScoreStep(Number.NaN);
        mock.ctx.currentTime = 16.05;
        audio.playScoreStep(Number.POSITIVE_INFINITY, { isXMult: true });
        audio.playScoreBurst(Number.NaN, false, {
          handType: 'unknown_hand' as unknown as HandType,
          primaryElement: 'ember',
        });
        audio.playSpellCast(
          makeBreakdown({
            handType: 'two_pair',
            fusionType: 'invalid_fusion' as unknown as FusionType,
            finalScore: Number.NaN,
            steps: [],
          }),
        );
        audio.playSpellImpact('frost', Number.NaN, false, Number.NaN);
      }).not.toThrow();
      expect(mock.oscLogs.length).toBeGreaterThan(0);

      // 2e) handleEvents scales spell impact intensity down ONLY for dry high_card (synergy 0 -> 0.62x),
      // keeping built high_card (3 wicks + >= 180 score -> synergy 1) at normal 1.0x and straight/fusion at 1.12x
      audio.setExternalScoreAudio(true);
      mock.clearLogs();
      mock.ctx.currentTime = 20;
      audio.handleEvents([
        {
          type: 'spell_cast',
          tick: 1,
          breakdown: makeBreakdown({
            handType: 'high_card',
            primaryElement: 'frost',
            finalScore: 22,
          }),
        },
        {
          type: 'damage_dealt',
          tick: 1,
          enemyId: 1,
          x: 100,
          y: 100,
          amount: 22,
          crit: false,
          element: 'frost',
          isSpell: true,
        },
      ]);
      const dryImpactPeak = mock.oscLogs[0]?.peakGain ?? 0;

      mock.clearLogs();
      mock.ctx.currentTime = 20.5;
      audio.handleEvents([
        {
          type: 'spell_cast',
          tick: 2,
          breakdown: makeBreakdown({
            handType: 'high_card',
            primaryElement: 'frost',
            finalScore: 240,
            steps: [
              { sourceType: 'wick', sourceId: 'w1', label: 'w1', chipsAfter: 60, multAfter: 2 },
              { sourceType: 'wick', sourceId: 'w2', label: 'w2', chipsAfter: 90, multAfter: 3 },
              { sourceType: 'wick', sourceId: 'w3', label: 'w3', chipsAfter: 120, multAfter: 4 },
            ],
          }),
        },
        {
          type: 'damage_dealt',
          tick: 2,
          enemyId: 1,
          x: 100,
          y: 100,
          amount: 240,
          crit: false,
          element: 'frost',
          isSpell: true,
        },
      ]);
      const builtHighCardImpactPeak = mock.oscLogs[0]?.peakGain ?? 0;

      mock.clearLogs();
      mock.ctx.currentTime = 21;
      audio.handleEvents([
        {
          type: 'spell_cast',
          tick: 3,
          breakdown: makeBreakdown({
            handType: 'straight',
            primaryElement: 'frost',
            finalScore: 680,
          }),
        },
        {
          type: 'damage_dealt',
          tick: 3,
          enemyId: 1,
          x: 100,
          y: 100,
          amount: 680,
          crit: false,
          element: 'frost',
          isSpell: true,
        },
      ]);
      const bigImpactPeak = mock.oscLogs[0]?.peakGain ?? 0;
      expect(dryImpactPeak).toBeGreaterThan(0);
      expect(builtHighCardImpactPeak).toBeGreaterThan(dryImpactPeak * 1.4);
      expect(bigImpactPeak).toBeGreaterThan(builtHighCardImpactPeak);

      // 2f) Muted SynthAudio produces zero oscillators and never throws
      audio.setMuted(true);
      mock.clearLogs();
      mock.ctx.currentTime = 22;
      audio.playScoreStep(3, { isXMult: true });
      audio.playScoreBurst(1200, true, {
        handType: 'full_house',
        primaryElement: 'thunder',
        synergyLevel: 2,
      });
      audio.playSpellCast(
        makeBreakdown({ handType: 'full_house', primaryElement: 'thunder' }),
      );
      expect(mock.oscLogs.length).toBe(0);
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

  it('resolves resolveActiveCastKeystone strictly by cast element, fusion inclusion & anti-high_card guard and scales burst/feel specs cleanly', () => {
    // 1) Missing or empty spellModifiers returns null
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({ handType: 'straight', primaryElement: 'ember' }),
      ),
    ).toBeNull();
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'straight',
          primaryElement: 'ember',
          spellModifiers: {},
        }),
      ),
    ).toBeNull();

    // 2) Exact 4-element matching
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'pair',
          primaryElement: 'ember',
          spellModifiers: { emberDetonateKeystone: true },
        }),
      ),
    ).toBe('ember_detonate');
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'flush',
          primaryElement: 'frost',
          spellModifiers: { frostShatterKeystone: true },
        }),
      ),
    ).toBe('frost_shatter');
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'straight',
          primaryElement: 'thunder',
          spellModifiers: { thunderBounceKeystone: true },
        }),
      ),
    ).toBe('thunder_bounce');
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'two_pair',
          primaryElement: 'shadow',
          spellModifiers: { shadowOvercritKeystone: true },
        }),
      ),
    ).toBe('shadow_overcrit');

    // 3) Cross-sect isolation: equipping 5 Frost NEVER lights up a pure Ember cast (and vice versa)
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'full_house',
          primaryElement: 'ember',
          spellModifiers: { frostShatterKeystone: true },
        }),
      ),
    ).toBeNull();
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'straight',
          primaryElement: 'thunder',
          spellModifiers: { shadowOvercritKeystone: true },
        }),
      ),
    ).toBeNull();

    // 4) Fusion casts unlock matching member keystones & prioritize primaryElement when both active
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'two_pair',
          primaryElement: 'ember',
          fusionType: 'ember_frost',
          spellModifiers: { frostShatterKeystone: true },
        }),
      ),
    ).toBe('frost_shatter');
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'two_pair',
          primaryElement: 'frost',
          fusionType: 'ember_frost',
          spellModifiers: {
            emberDetonateKeystone: true,
            frostShatterKeystone: true,
          },
        }),
      ),
    ).toBe('frost_shatter');
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'two_pair',
          primaryElement: 'ember',
          fusionType: 'ember_frost',
          spellModifiers: { thunderBounceKeystone: true },
        }),
      ),
    ).toBeNull();

    // 5) Anti-mashing guard: dry non-fusion high_card (tier 0) NEVER triggers any 5-sect keystone
    expect(
      resolveActiveCastKeystone(
        makeBreakdown({
          handType: 'high_card',
          primaryElement: 'ember',
          fusionType: null,
          spellModifiers: {
            emberDetonateKeystone: true,
            frostShatterKeystone: true,
            thunderBounceKeystone: true,
            shadowOvercritKeystone: true,
          },
        }),
      ),
    ).toBeNull();

    // 6) Visual spec (+18 radius, +0.08s duration, synergyLevel=2) & impact feel boost (trauma <= 0.45)
    const basePair = makeBreakdown({
      handType: 'two_pair',
      primaryElement: 'thunder',
      finalScore: 300,
    });
    const keystonePair = makeBreakdown({
      handType: 'two_pair',
      primaryElement: 'thunder',
      finalScore: 300,
      spellModifiers: { thunderBounceKeystone: true },
    });
    const baseSpec = resolveCastBurstVisualSpec(basePair);
    const ksSpec = resolveCastBurstVisualSpec(keystonePair);
    expect(baseSpec.keystone).toBeNull();
    expect(ksSpec.keystone).toBe('thunder_bounce');
    expect(ksSpec.maxRadius).toBe(baseSpec.maxRadius + 18);
    expect(ksSpec.duration).toBeCloseTo(baseSpec.duration + 0.08, 6);
    expect(ksSpec.synergyLevel).toBe(2);

    const baseFeel = resolveCastImpactFeel(basePair);
    const ksFeel = resolveCastImpactFeel(keystonePair);
    expect(baseFeel.keystone).toBeNull();
    expect(ksFeel.keystone).toBe('thunder_bounce');
    expect(ksFeel.synergyLevel).toBe(2);
    expect(ksFeel.trauma).toBeGreaterThanOrEqual(0.39);
    expect(ksFeel.trauma).toBeLessThanOrEqual(0.45);
    expect(ksFeel.hitstopSec).toBeGreaterThanOrEqual(0.052);
    expect(ksFeel.heavyHitstop).toBe(true);
    expect(ksFeel.cameraKick).toBeGreaterThanOrEqual(5.2);
    expect(ksFeel.splatCount).toBe(baseFeel.splatCount + 4);
    expect(ksFeel.playerPulse).toBe(1.0);

    // Fusion + keystone caps trauma cleanly at 0.45
    const fusionKeystoneFeel = resolveCastImpactFeel(
      makeBreakdown({
        handType: 'full_house',
        primaryElement: 'ember',
        fusionType: 'ember_shadow',
        finalScore: 5000,
        spellModifiers: { emberDetonateKeystone: true },
      }),
    );
    expect(fusionKeystoneFeel.keystone).toBe('ember_detonate');
    expect(fusionKeystoneFeel.trauma).toBeLessThanOrEqual(0.45);
    expect(fusionKeystoneFeel.trauma).toBeGreaterThanOrEqual(0.43);
    expect(fusionKeystoneFeel.hitstopSec).toBeGreaterThanOrEqual(0.064);
    expect(fusionKeystoneFeel.cameraKick).toBeGreaterThanOrEqual(6.0);
  });

  it('renders all four 5-sect keystone crowns with zero earcut, strict §7 compliance, low-quality guard, reduced-motion guard & zero CombatSim hash drift', () => {
    const scene = makeStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internal = renderer as unknown as {
      activeCastBurstCount: number;
      hitstopTimer: number;
      trauma: number;
      camKickX: number;
      camKickY: number;
      castBursts: Array<{
        active: boolean;
        kind: string;
        keystone: CastKeystoneKind | null;
      }>;
      fxGraphics: {
        lineColors: number[];
        ops: {
          lineBetween: number;
          strokePath: number;
          fillPath: number;
          arc: number;
          strokeCircle: number;
          fillCircle: number;
          fillTriangle: number;
        };
      };
    };

    const sim = new CombatSim({
      seed: 'keystone-crown-visual-test',
      night: 8,
      startingWeapons: [],
    });
    const snap = sim.getSnapshot();

    const keystoneCases: Array<{
      keystone: CastKeystoneKind;
      base: ScoreBreakdown;
      crowned: ScoreBreakdown;
    }> = [
      {
        keystone: 'ember_detonate',
        base: makeBreakdown({ handType: 'two_pair', primaryElement: 'ember' }),
        crowned: makeBreakdown({
          handType: 'two_pair',
          primaryElement: 'ember',
          spellModifiers: { emberDetonateKeystone: true },
        }),
      },
      {
        keystone: 'frost_shatter',
        base: makeBreakdown({ handType: 'flush', primaryElement: 'frost' }),
        crowned: makeBreakdown({
          handType: 'flush',
          primaryElement: 'frost',
          spellModifiers: { frostShatterKeystone: true },
        }),
      },
      {
        keystone: 'thunder_bounce',
        base: makeBreakdown({ handType: 'straight', primaryElement: 'thunder' }),
        crowned: makeBreakdown({
          handType: 'straight',
          primaryElement: 'thunder',
          spellModifiers: { thunderBounceKeystone: true },
        }),
      },
      {
        keystone: 'shadow_overcrit',
        base: makeBreakdown({ handType: 'full_house', primaryElement: 'shadow' }),
        crowned: makeBreakdown({
          handType: 'full_house',
          primaryElement: 'shadow',
          spellModifiers: { shadowOvercritKeystone: true },
        }),
      },
    ];

    const sumGeoOps = () =>
      internal.fxGraphics.ops.strokePath +
      internal.fxGraphics.ops.lineBetween +
      internal.fxGraphics.ops.fillTriangle;

    for (const c of keystoneCases) {
      // Measure normal cast ops at high quality
      renderer.setGraphicsQuality('high');
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.onSimEvents([{ type: 'spell_cast', tick: 10, breakdown: c.base }]);
      const baseBefore = sumGeoOps();
      renderer.render(snap, 1 / 60, [], null);
      const baseOps = sumGeoOps() - baseBefore;

      // Measure crowned keystone cast ops at high quality
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      internal.fxGraphics.lineColors.length = 0;
      renderer.onSimEvents([{ type: 'spell_cast', tick: 11, breakdown: c.crowned }]);
      expect(
        internal.castBursts.some((b) => b.active && b.keystone === c.keystone),
      ).toBe(true);
      const ksBefore = sumGeoOps();
      const fillCircleBefore = internal.fxGraphics.ops.fillCircle;
      const fillPathBefore = internal.fxGraphics.ops.fillPath;
      renderer.render(snap, 1 / 60, [], null);
      const highKsOps = sumGeoOps() - ksBefore;

      expect(highKsOps).toBeGreaterThan(baseOps + 5);
      expect(internal.fxGraphics.ops.fillCircle - fillCircleBefore).toBe(0);
      expect(internal.fxGraphics.ops.fillPath - fillPathBefore).toBe(0);

      // ART_UI_DIRECTION §7 guard: 5 Ember outer linework NEVER uses danger red 0xc8412d
      if (c.keystone === 'ember_detonate') {
        expect(internal.fxGraphics.lineColors).not.toContain(0xc8412d);
      }

      // Low quality renders simplified core motif with strictly fewer ops & 0 fillCircle
      renderer.setGraphicsQuality('low');
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.onSimEvents([{ type: 'spell_cast', tick: 12, breakdown: c.crowned }]);
      const lowBefore = sumGeoOps();
      const lowFillCircleBefore = internal.fxGraphics.ops.fillCircle;
      renderer.render(snap, 1 / 60, [], null);
      const lowKsOps = sumGeoOps() - lowBefore;
      expect(lowKsOps).toBeLessThan(highKsOps);
      expect(internal.fxGraphics.ops.fillCircle - lowFillCircleBefore).toBe(0);

      // Decay cleanly to 0 and clear keystone slot
      for (let f = 0; f < 65; f++) {
        renderer.render(snap, 1 / 60, [], null);
      }
      expect(internal.activeCastBurstCount).toBe(0);
      expect(internal.castBursts.every((b) => b.keystone === null)).toBe(true);
    }

    // resetTransientVfx clears active keystone immediately
    renderer.setGraphicsQuality('high');
    renderer.onSimEvents([
      { type: 'spell_cast', tick: 20, breakdown: keystoneCases[0].crowned },
    ]);
    expect(internal.castBursts.some((b) => b.keystone === 'ember_detonate')).toBe(true);
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    expect(internal.castBursts.every((b) => b.keystone === null)).toBe(true);

    // Accessibility guards: reduceScreenMotion = true & screenShakeScale = 0 -> 0 trauma/hitstop/kick even on fusion+keystone
    const fusionKeystone = makeBreakdown({
      handType: 'full_house',
      primaryElement: 'ember',
      fusionType: 'ember_thunder',
      finalScore: 4200,
      spellModifiers: { emberDetonateKeystone: true },
    });
    renderer.setReduceScreenMotion(true);
    renderer.onSimEvents([{ type: 'spell_cast', tick: 30, breakdown: fusionKeystone }]);
    expect(internal.trauma).toBe(0);
    expect(internal.hitstopTimer).toBe(0);
    expect(internal.camKickX).toBe(0);
    expect(internal.camKickY).toBe(0);

    renderer.setReduceScreenMotion(false);
    renderer.setShakeScale(0);
    renderer.resetTransientVfx(snap.player.x, snap.player.y);
    renderer.onSimEvents([{ type: 'spell_cast', tick: 31, breakdown: fusionKeystone }]);
    expect(internal.trauma).toBe(0);
    expect(internal.hitstopTimer).toBe(0);
    expect(internal.camKickX).toBe(0);
    expect(internal.camKickY).toBe(0);

    // Pure presentation guarantee: zero CombatSim stateHash drift across 120 ticks with rendered keystone bursts
    renderer.setShakeScale(1);
    const simVis = new CombatSim({ seed: 'keystone-hash-parity', night: 6, startingWeapons: [] });
    const simRef = new CombatSim({ seed: 'keystone-hash-parity', night: 6, startingWeapons: [] });
    for (let t = 0; t < 120; t++) {
      const inp = { moveX: t % 40 < 20 ? 1 : -1, moveY: 0, dash: t === 30 };
      simVis.step(inp);
      simRef.step(inp);
      const evs = simVis.events.drain();
      simRef.events.drain();
      renderer.onSimEvents(evs, simVis.getSnapshot().boss);
      if (t === 60) {
        renderer.onSimEvents([
          { type: 'spell_cast', tick: t, breakdown: keystoneCases[2].crowned },
        ]);
      }
      renderer.render(simVis.getSnapshot(), 1 / 60, [], null);
    }
    expect(simVis.getStateHash()).toBe(simRef.getStateHash());

    renderer.destroy();
  });

  it('triggers distinct procedural SynthAudio flourishes for all four 5-sect keystones, scales impact to 1.15x, and guards NaN/muted/headless', () => {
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
            if (v <= 0) throw new RangeError(`Requires v > 0, got ${v}`);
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
          type: 'lowpass',
          Q: makeParam(),
          frequency: makeParam(),
          connect() {},
        }),
        createBuffer: (_c: number, len: number) => ({
          getChannelData: () => new Float32Array(len),
        }),
        createBufferSource: () => ({
          buffer: null,
          connect() {},
          start(t = 0) {
            assertFinite(t, 'BufferSource.start');
          },
          stop(t = 0) {
            assertFinite(t, 'BufferSource.stop');
          },
        }),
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
              assertFinite(t, 'Oscillator.start');
              entry.startTime = t;
            },
            stop(t = 0) {
              assertFinite(t, 'Oscillator.stop');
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
        clearLogs: () => {
          oscLogs.length = 0;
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
      const mock = createFakeAudioContext();
      gObj.AudioContext = function MockAudioContext() {
        return mock.ctx;
      };
      const audio = new SynthAudio();
      audio.unlock();

      // 1) 5 Ember (ember_detonate): twin drums 150->58Hz & 128->48Hz + 587.33Hz golden bell
      mock.clearLogs();
      mock.ctx.currentTime = 10.0;
      audio.playScoreBurst(1200, false, {
        handType: 'two_pair',
        primaryElement: 'ember',
        synergyLevel: 2,
        keystone: 'ember_detonate',
      });
      expect(mock.oscLogs.some((o) => o.freqs.includes(150) && o.freqs.includes(58))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(128) && o.freqs.includes(48))).toBe(true);
      expect(
        mock.oscLogs.some((o) => o.freqs.includes(587.33) && o.startTime > 10.01),
      ).toBe(true);

      // 2) 5 Frost (frost_shatter): 3-note crystal chime cascade 1760 -> 2093 -> 2637Hz
      mock.clearLogs();
      mock.ctx.currentTime = 12.0;
      audio.playScoreBurst(1400, false, {
        handType: 'flush',
        primaryElement: 'frost',
        synergyLevel: 2,
        keystone: 'frost_shatter',
      });
      expect(mock.oscLogs.some((o) => o.freqs.includes(1760))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(2093))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(2637))).toBe(true);

      // 3) 5 Thunder (thunder_bounce): 3-hop ricochet arc arpeggio 1174.66 -> 880 -> 1567.98Hz
      mock.clearLogs();
      mock.ctx.currentTime = 14.0;
      audio.playScoreBurst(1600, false, {
        handType: 'straight',
        primaryElement: 'thunder',
        synergyLevel: 2,
        keystone: 'thunder_bounce',
      });
      expect(
        mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(1174.66)),
      ).toBe(true);
      expect(
        mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(880)),
      ).toBe(true);
      expect(
        mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(1567.98)),
      ).toBe(true);

      // 4) 5 Shadow (shadow_overcrit): cold-string slash 1480->440Hz + deep sub-hum 110->55Hz (tested via playSpellCast too!)
      mock.clearLogs();
      mock.ctx.currentTime = 16.0;
      audio.playSpellCast(
        makeBreakdown({
          handType: 'full_house',
          primaryElement: 'shadow',
          finalScore: 2200,
          spellModifiers: { shadowOvercritKeystone: true },
        }),
      );
      expect(mock.oscLogs.some((o) => o.freqs.includes(1480) && o.freqs.includes(440))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(110) && o.freqs.includes(55))).toBe(true);

      // 5) handleEvents amplifies keystone spell impact to 1.15x (higher than standard 1.0x two_pair)
      audio.setExternalScoreAudio(true);
      mock.clearLogs();
      mock.ctx.currentTime = 20.0;
      audio.handleEvents([
        {
          type: 'spell_cast',
          tick: 1,
          breakdown: makeBreakdown({
            handType: 'two_pair',
            primaryElement: 'frost',
            finalScore: 300,
          }),
        },
        {
          type: 'damage_dealt',
          tick: 1,
          enemyId: 1,
          x: 100,
          y: 100,
          amount: 300,
          crit: false,
          element: 'frost',
          isSpell: true,
        },
      ]);
      const normalImpactPeak = mock.oscLogs[0]?.peakGain ?? 0;

      mock.clearLogs();
      mock.ctx.currentTime = 21.0;
      audio.handleEvents([
        {
          type: 'spell_cast',
          tick: 2,
          breakdown: makeBreakdown({
            handType: 'two_pair',
            primaryElement: 'frost',
            finalScore: 300,
            spellModifiers: { frostShatterKeystone: true },
          }),
        },
        {
          type: 'damage_dealt',
          tick: 2,
          enemyId: 1,
          x: 100,
          y: 100,
          amount: 300,
          crit: false,
          element: 'frost',
          isSpell: true,
        },
      ]);
      const keystoneImpactPeak = mock.oscLogs[0]?.peakGain ?? 0;
      expect(normalImpactPeak).toBeGreaterThan(0);
      expect(keystoneImpactPeak).toBeGreaterThan(normalImpactPeak * 1.1);

      // 6) NaN finalScore + keystone & muted safety
      mock.clearLogs();
      mock.ctx.currentTime = 23.0;
      expect(() => {
        audio.playScoreBurst(Number.NaN, false, {
          handType: 'two_pair',
          primaryElement: 'ember',
          keystone: 'ember_detonate',
        });
      }).not.toThrow();
      expect(mock.oscLogs.length).toBeGreaterThan(0);

      audio.setMuted(true);
      mock.clearLogs();
      audio.playScoreBurst(2000, false, {
        handType: 'full_house',
        primaryElement: 'frost',
        keystone: 'frost_shatter',
      });
      expect(mock.oscLogs.length).toBe(0);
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
