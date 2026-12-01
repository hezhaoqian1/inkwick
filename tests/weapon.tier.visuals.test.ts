import { describe, expect, it, vi } from 'vitest';
import type { InputFrame, WeaponId, WeaponTier } from '../src/sim/contracts';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
  type HazardEntity,
  type OrbitalEntity,
  type ProjectileEntity,
  type ShockwaveEffect,
  type SlashEffect,
} from '../src/sim/combat';
import { SynthAudio } from '../src/audio/SynthAudio';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: {
      ADD: 1,
    },
  },
}));

vi.mock('../src/render/InkTextures', () => ({
  TEXTURE_KEYS: {
    RICE_PAPER: 'rice_paper',
    ARENA_VIGNETTE: 'arena_vignette',
    VIEWPORT_VIGNETTE: 'viewport_vignette',
    PLAYER_LANTERN: 'player_lantern',
    PLAYER_WALKER_GLOW: 'player_walker_glow',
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

import { ArenaRenderer } from '../src/render/ArenaRenderer';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

const DANGER_VERMILION = 0xc8412d;

interface InstrumentedGraphics {
  depth: number;
  visible: boolean;
  strokeCircleCount: number;
  lineBetweenCount: number;
  strokePathCount: number;
  fillPathCount: number;
  strokeColors: number[];
  clear(): InstrumentedGraphics;
  setDepth(d?: number): InstrumentedGraphics;
  setScrollFactor(): InstrumentedGraphics;
  setVisible(v: boolean): InstrumentedGraphics;
  fillStyle(): InstrumentedGraphics;
  fillRect(): InstrumentedGraphics;
  fillRoundedRect(): InstrumentedGraphics;
  fillCircle(): InstrumentedGraphics;
  fillEllipse(): InstrumentedGraphics;
  fillTriangle(): InstrumentedGraphics;
  lineStyle(_w?: number, color?: number): InstrumentedGraphics;
  strokeRect(): InstrumentedGraphics;
  strokeRoundedRect(): InstrumentedGraphics;
  strokeCircle(): InstrumentedGraphics;
  lineBetween(): InstrumentedGraphics;
  beginPath(): InstrumentedGraphics;
  moveTo(): InstrumentedGraphics;
  lineTo(): InstrumentedGraphics;
  arc(): InstrumentedGraphics;
  closePath(): InstrumentedGraphics;
  strokePath(): InstrumentedGraphics;
  fillPath(): InstrumentedGraphics;
  destroy(): void;
}

function createInstrumentedScene() {
  const graphicsList: InstrumentedGraphics[] = [];
  const images: Array<{
    x: number;
    y: number;
    depth: number;
    scaleX: number;
    scaleY: number;
    visible: boolean;
    texture: { key: string };
  }> = [];

  const makeImage = (x: number, y: number, key: string) => {
    const img = {
      x,
      y,
      depth: 0,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      tint: 0xffffff,
      isTinted: false,
      texture: { key },
      setOrigin() {
        return img;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') img.depth = d;
        return img;
      },
      setBlendMode() {
        return img;
      },
      setScale(sx: number, sy?: number) {
        img.scaleX = sx;
        img.scaleY = sy ?? sx;
        return img;
      },
      setAlpha(a: number) {
        img.alpha = a;
        return img;
      },
      setVisible(v: boolean) {
        img.visible = v;
        return img;
      },
      setDisplaySize() {
        return img;
      },
      setScrollFactor() {
        return img;
      },
      setPosition(nx: number, ny: number) {
        img.x = nx;
        img.y = ny;
        return img;
      },
      setRotation(r: number) {
        img.rotation = r;
        return img;
      },
      setTint(t: number) {
        img.tint = t;
        img.isTinted = true;
        return img;
      },
      setTintFill(t: number) {
        img.tint = t;
        img.isTinted = true;
        return img;
      },
      clearTint() {
        img.tint = 0xffffff;
        img.isTinted = false;
        return img;
      },
      setTexture(k: string) {
        img.texture = { key: k };
        return img;
      },
      destroy() {},
    };
    images.push(img);
    return img;
  };

  const makeGraphics = (): InstrumentedGraphics => {
    let activeLineColor = 0;
    let pathLineCount = 0;
    let pathClosed = false;
    const g: InstrumentedGraphics = {
      depth: 0,
      visible: true,
      strokeCircleCount: 0,
      lineBetweenCount: 0,
      strokePathCount: 0,
      fillPathCount: 0,
      strokeColors: [],
      clear() {
        g.strokeCircleCount = 0;
        g.lineBetweenCount = 0;
        g.strokePathCount = 0;
        g.fillPathCount = 0;
        g.strokeColors.length = 0;
        pathLineCount = 0;
        pathClosed = false;
        return g;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') g.depth = d;
        return g;
      },
      setScrollFactor() {
        return g;
      },
      setVisible(v: boolean) {
        g.visible = v;
        return g;
      },
      fillStyle() {
        return g;
      },
      fillRect() {
        return g;
      },
      fillRoundedRect() {
        return g;
      },
      fillCircle() {
        return g;
      },
      fillEllipse() {
        return g;
      },
      fillTriangle() {
        return g;
      },
      lineStyle(_w?: number, color?: number) {
        if (typeof color === 'number') {
          activeLineColor = color;
        }
        return g;
      },
      strokeRect() {
        g.strokeColors.push(activeLineColor);
        return g;
      },
      strokeRoundedRect() {
        g.strokeColors.push(activeLineColor);
        return g;
      },
      strokeCircle() {
        g.strokeCircleCount += 1;
        g.strokeColors.push(activeLineColor);
        return g;
      },
      lineBetween() {
        g.lineBetweenCount += 1;
        g.strokeColors.push(activeLineColor);
        return g;
      },
      beginPath() {
        pathLineCount = 0;
        pathClosed = false;
        return g;
      },
      moveTo() {
        return g;
      },
      lineTo() {
        pathLineCount += 1;
        return g;
      },
      arc() {
        return g;
      },
      closePath() {
        pathClosed = true;
        return g;
      },
      strokePath() {
        g.strokePathCount += 1;
        if (pathClosed && pathLineCount >= 5) {
          g.strokeCircleCount += 1;
        }
        pathLineCount = 0;
        pathClosed = false;
        g.strokeColors.push(activeLineColor);
        return g;
      },
      fillPath() {
        g.fillPathCount += 1;
        return g;
      },
      destroy() {},
    };
    graphicsList.push(g);
    return g;
  };

  const makeText = (x: number, y: number, text: string) => {
    const t = {
      x,
      y,
      text,
      visible: true,
      alpha: 1,
      width: text.length * 10,
      setText(v: string) {
        t.text = v;
        return t;
      },
      setColor() {
        return t;
      },
      setStroke() {
        return t;
      },
      setFontFamily() {
        return t;
      },
      setFontSize() {
        return t;
      },
      setOrigin() {
        return t;
      },
      setDepth() {
        return t;
      },
      setScrollFactor() {
        return t;
      },
      setVisible(v: boolean) {
        t.visible = v;
        return t;
      },
      setPosition(nx: number, ny: number) {
        t.x = nx;
        t.y = ny;
        return t;
      },
      setScale() {
        return t;
      },
      setAlpha(a: number) {
        t.alpha = a;
        return t;
      },
      setResolution() {
        return t;
      },
      destroy() {},
    };
    return t;
  };

  const makeContainer = (x: number, y: number) => {
    const c = {
      x,
      y,
      visible: true,
      setScrollFactor() {
        return c;
      },
      setDepth() {
        return c;
      },
      setVisible(v: boolean) {
        c.visible = v;
        return c;
      },
      setPosition(nx: number, ny: number) {
        c.x = nx;
        c.y = ny;
        return c;
      },
      setRotation() {
        return c;
      },
      setY(ny: number) {
        c.y = ny;
        return c;
      },
      setAlpha() {
        return c;
      },
      setScale() {
        return c;
      },
      add() {
        return c;
      },
      destroy() {},
    };
    return c;
  };

  const scene = {
    scale: { width: 1280, height: 720 },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        setBounds() {},
      },
    },
    add: {
      rectangle: () => ({
        setDepth() {
          return this;
        },
        destroy() {},
      }),
      tileSprite: () => ({
        setDepth() {
          return this;
        },
        destroy() {},
      }),
      graphics: () => makeGraphics(),
      image: (x: number, y: number, key: string) => makeImage(x, y, key),
      text: (x: number, y: number, txt: string) => makeText(x, y, txt),
      container: (x: number, y: number) => makeContainer(x, y),
    },
  };

  return { scene, graphicsList, images };
}

function makeBaseSnapshot(overrides: Partial<CombatSnapshot> = {}): CombatSnapshot {
  const sim = new CombatSim({
    seed: 'weapon-tier-vis-base',
    startingWeapons: [],
  });
  const base = sim.getSnapshot();
  return {
    ...base,
    enemies: [],
    projectiles: [],
    slashes: [],
    shockwaves: [],
    orbitals: [],
    hazards: [],
    spellEffects: [],
    drops: [],
    ...overrides,
  };
}

describe('8-Weapon T3 / T4 visual & audio mastery evolution', () => {
  it('propagates weaponTier metadata across all 8 weapons at T1 / T3 / T4 without RNG or stateHash drift', () => {
    const tiers: readonly WeaponTier[] = [1, 3, 4];

    for (const tier of tiers) {
      // 1. brush_edge -> SlashEffect.weaponTier
      const simBrush = new CombatSim({
        seed: `wt-brush-${tier}`,
        startingWeapons: [{ id: 'brush_edge', tier, cooldownRemaining: 0 }],
      });
      const pB = simBrush.getSnapshot().player;
      simBrush.spawnEnemy('ink_spirit', pB.x + 70, pB.y);
      simBrush.step(IDLE);
      expect(simBrush.getSnapshot().slashes[0]?.weaponTier).toBe(tier);

      // 2. talisman_dart -> ProjectileEntity.weaponTier
      const simDart = new CombatSim({
        seed: `wt-dart-${tier}`,
        startingWeapons: [{ id: 'talisman_dart', tier, cooldownRemaining: 0 }],
      });
      const pD = simDart.getSnapshot().player;
      simDart.spawnEnemy('ink_spirit', pD.x + 140, pD.y);
      simDart.step(IDLE);
      const darts = simDart.getSnapshot().projectiles.filter((p) => p.weaponId === 'talisman_dart');
      expect(darts.length).toBeGreaterThanOrEqual(1);
      for (const dart of darts) {
        expect(dart.weaponTier).toBe(tier);
      }

      // 3. lantern_flame -> ProjectileEntity.weaponTier + detonated ember_blast ShockwaveEffect.weaponTier
      const simFlame = new CombatSim({
        seed: `wt-flame-${tier}`,
        startingWeapons: [{ id: 'lantern_flame', tier, cooldownRemaining: 0 }],
      });
      const pF = simFlame.getSnapshot().player;
      simFlame.spawnEnemy('inkstone_golem', pF.x + 75, pF.y);
      simFlame.step(IDLE);
      const flameProj = simFlame.getSnapshot().projectiles.find((p) => p.weaponId === 'lantern_flame');
      expect(flameProj?.weaponTier).toBe(tier);
      let sawEmberBlastTier: WeaponTier | undefined;
      for (let t = 0; t < 20; t++) {
        simFlame.step(IDLE);
        const sw = simFlame.getSnapshot().shockwaves.find((s) => s.kind === 'ember_blast');
        if (sw) {
          sawEmberBlastTier = sw.weaponTier;
          break;
        }
      }
      expect(sawEmberBlastTier).toBe(tier);

      // 4. ink_bolt -> ProjectileEntity.weaponTier
      const simBolt = new CombatSim({
        seed: `wt-bolt-${tier}`,
        startingWeapons: [{ id: 'ink_bolt', tier, cooldownRemaining: 0 }],
      });
      const pI = simBolt.getSnapshot().player;
      simBolt.spawnEnemy('ink_spirit', pI.x + 160, pI.y);
      simBolt.step(IDLE);
      expect(
        simBolt.getSnapshot().projectiles.find((p) => p.weaponId === 'ink_bolt')?.weaponTier,
      ).toBe(tier);

      // 5. bronze_bell -> bronze_bell ShockwaveEffect.weaponTier
      const simBell = new CombatSim({
        seed: `wt-bell-${tier}`,
        startingWeapons: [{ id: 'bronze_bell', tier, cooldownRemaining: 0 }],
      });
      const pBell = simBell.getSnapshot().player;
      simBell.spawnEnemy('ink_spirit', pBell.x + 60, pBell.y);
      simBell.step(IDLE);
      expect(
        simBell.getSnapshot().shockwaves.find((s) => s.kind === 'bronze_bell')?.weaponTier,
      ).toBe(tier);

      // 6. paper_umbrella -> OrbitalEntity.weaponTier & tier
      const simUmb = new CombatSim({
        seed: `wt-umb-${tier}`,
        startingWeapons: [{ id: 'paper_umbrella', tier, cooldownRemaining: 0 }],
      });
      const orbs = simUmb.getSnapshot().orbitals;
      expect(orbs.length).toBeGreaterThanOrEqual(1);
      for (const orb of orbs) {
        expect(orb.tier).toBe(tier);
        expect(orb.weaponTier).toBe(tier);
      }

      // 7. abacus_bead -> ProjectileEntity.weaponTier
      const simBead = new CombatSim({
        seed: `wt-bead-${tier}`,
        startingWeapons: [{ id: 'abacus_bead', tier, cooldownRemaining: 0 }],
      });
      const pBead = simBead.getSnapshot().player;
      simBead.spawnEnemy('ink_spirit', pBead.x + 140, pBead.y);
      simBead.step(IDLE);
      expect(
        simBead.getSnapshot().projectiles.find((p) => p.weaponId === 'abacus_bead')?.weaponTier,
      ).toBe(tier);

      // 8. incense_burner -> HazardEntity.weaponTier
      const simInc = new CombatSim({
        seed: `wt-inc-${tier}`,
        startingWeapons: [{ id: 'incense_burner', tier, cooldownRemaining: 0 }],
      });
      const pInc = simInc.getSnapshot().player;
      simInc.spawnEnemy('ink_spirit', pInc.x + 110, pInc.y);
      simInc.step(IDLE);
      expect(
        simInc.getSnapshot().hazards.find((h) => h.weaponId === 'incense_burner')?.weaponTier,
      ).toBe(tier);
    }

    // Determinism check: two independent T4 multi-weapon runs yield bit-identical stateHash & RNG
    const arsenal = [
      { id: 'brush_edge' as WeaponId, tier: 4 as WeaponTier, cooldownRemaining: 0 },
      { id: 'talisman_dart' as WeaponId, tier: 4 as WeaponTier, cooldownRemaining: 0 },
      { id: 'lantern_flame' as WeaponId, tier: 4 as WeaponTier, cooldownRemaining: 0 },
      { id: 'bronze_bell' as WeaponId, tier: 4 as WeaponTier, cooldownRemaining: 0 },
      { id: 'paper_umbrella' as WeaponId, tier: 4 as WeaponTier, cooldownRemaining: 0 },
      { id: 'incense_burner' as WeaponId, tier: 4 as WeaponTier, cooldownRemaining: 0 },
    ];
    const runA = new CombatSim({ seed: 'wt-det-t4', startingWeapons: arsenal });
    const runB = new CombatSim({ seed: 'wt-det-t4', startingWeapons: arsenal });
    for (let i = 0; i < 120; i++) {
      const inp: InputFrame = { moveX: i % 40 < 20 ? 1 : -1, moveY: 0, dash: i === 30 };
      runA.step(inp);
      runB.step(inp);
    }
    expect(runA.getStateHash()).toBe(runB.getStateHash());
    expect(runA.rng.getState()).toBe(runB.rng.getState());
  });

  it('escalates ArenaRenderer draw richness across T1 < T3 < T4 for all 8 weapons with zero danger-red strokes', () => {
    const measureForTier = (tier: WeaponTier) => {
      const { scene, graphicsList, images } = createInstrumentedScene();
      const renderer = new ArenaRenderer(
        scene as unknown as import('phaser').Scene,
        DEFAULT_ARENA_CONFIG,
      );

      const base = makeBaseSnapshot();
      const px = base.player.x;
      const py = base.player.y;

      const slash: SlashEffect = {
        id: 1,
        weaponId: 'brush_edge',
        weaponTier: tier,
        x: px,
        y: py,
        angle: 0,
        arcRad: (120 * Math.PI) / 180,
        radius: 120,
        timer: 0.18,
        duration: 0.22,
        swingDir: 1,
        hadCrit: false,
      };

      const projectiles: ProjectileEntity[] = [
        {
          id: 10,
          owner: 'player',
          weaponId: 'talisman_dart',
          weaponTier: tier,
          x: px + 80,
          y: py - 20,
          vx: 500,
          vy: 0,
          radius: 6,
          damage: 10,
          pierceLeft: 0,
          bouncesLeft: 0,
          lifetime: 1,
          maxLifetime: 1,
          knockback: 40,
          critChance: 0,
          critMult: 1.5,
          hitIds: [],
        },
        {
          id: 11,
          owner: 'player',
          weaponId: 'lantern_flame',
          weaponTier: tier,
          x: px + 95,
          y: py + 15,
          vx: 330,
          vy: 0,
          radius: 10,
          damage: 20,
          pierceLeft: 0,
          bouncesLeft: 0,
          lifetime: 1,
          maxLifetime: 1,
          knockback: 60,
          critChance: 0,
          critMult: 1.5,
          element: 'ember',
          hitIds: [],
        },
        {
          id: 12,
          owner: 'player',
          weaponId: 'ink_bolt',
          weaponTier: tier,
          x: px + 110,
          y: py - 45,
          vx: 640,
          vy: 0,
          radius: 7,
          damage: 18,
          pierceLeft: 2,
          bouncesLeft: 0,
          lifetime: 1,
          maxLifetime: 1,
          knockback: 50,
          critChance: 0,
          critMult: 1.5,
          hitIds: [],
        },
        {
          id: 13,
          owner: 'player',
          weaponId: 'abacus_bead',
          weaponTier: tier,
          x: px + 125,
          y: py + 45,
          vx: 520,
          vy: 0,
          radius: 7,
          damage: 14,
          pierceLeft: 0,
          bouncesLeft: 3,
          lifetime: 1,
          maxLifetime: 1,
          knockback: 35,
          critChance: 0,
          critMult: 1.5,
          hitIds: [],
        },
      ];

      const shockwaves: ShockwaveEffect[] = [
        {
          id: 20,
          kind: 'bronze_bell',
          weaponTier: tier,
          x: px,
          y: py,
          radius: 145,
          timer: 0.24,
          duration: 0.36,
        },
        {
          id: 21,
          kind: 'ember_blast',
          weaponTier: tier,
          x: px + 110,
          y: py,
          radius: 85,
          timer: 0.22,
          duration: 0.32,
          element: 'ember',
        },
      ];

      const orbitals: OrbitalEntity[] = [
        {
          id: 30,
          weaponIndex: 0,
          weaponId: 'paper_umbrella',
          tier,
          weaponTier: tier,
          angle: 0.8,
          orbitRadius: 90,
          angularSpeed: 4,
          x: px + 90 * Math.cos(0.8),
          y: py + 90 * Math.sin(0.8),
          radius: 20,
          damage: 15,
          knockback: 60,
        },
      ];

      const hazards: HazardEntity[] = [
        {
          id: 40,
          kind: 'incense_smoke',
          weaponId: 'incense_burner',
          weaponTier: tier,
          x: px - 120,
          y: py,
          radius: 96,
          timer: 3.0,
          duration: 4.0,
          tickInterval: 0.4,
          tickAccum: 0,
          damagePerTick: 8,
          slowFactor: 0.65,
          critChance: 0,
          critMult: 1.5,
          element: 'ember',
        },
      ];

      const snap = makeBaseSnapshot({
        slashes: [slash],
        projectiles,
        shockwaves,
        orbitals,
        hazards,
      });

      renderer.render(snap, 1 / 60, [], null);

      const fxG = graphicsList.find((g) => g.depth === 15)!;
      const hazardG = graphicsList.find((g) => g.depth === 5.5)!;
      const dartSprite = images.find((img) => img.texture.key === 'proj_dart')!;

      const result = {
        fxStrokeCircles: fxG.strokeCircleCount,
        fxLines: fxG.lineBetweenCount,
        fxStrokePaths: fxG.strokePathCount,
        fxFillPaths: fxG.fillPathCount,
        hazardStrokeCircles: hazardG.strokeCircleCount,
        hazardLines: hazardG.lineBetweenCount,
        dartScale: dartSprite.scaleX,
        hasDangerStroke:
          fxG.strokeColors.includes(DANGER_VERMILION) ||
          hazardG.strokeColors.includes(DANGER_VERMILION),
      };

      renderer.destroy();
      return result;
    };

    const m1 = measureForTier(1);
    const m3 = measureForTier(3);
    const m4 = measureForTier(4);

    // ART_UI_DIRECTION.md §7: zero danger-vermilion strokes on player weapon VFX at any tier!
    expect(m1.hasDangerStroke).toBe(false);
    expect(m3.hasDangerStroke).toBe(false);
    expect(m4.hasDangerStroke).toBe(false);

    // Projectile silhouette boost (+12% at T3, +22% at T4)
    expect(m3.dartScale).toBeGreaterThan(m1.dartScale);
    expect(m4.dartScale).toBeGreaterThan(m3.dartScale);

    // FX layer: T3 enriches trails/rings/arcs over T1; T4 adds incandescent cores & 4-point star glints over T3
    expect(m3.fxStrokeCircles).toBeGreaterThan(m1.fxStrokeCircles);
    expect(m4.fxStrokeCircles).toBeGreaterThan(m3.fxStrokeCircles);
    expect(m3.fxLines).toBeGreaterThan(m1.fxLines);
    expect(m4.fxLines).toBeGreaterThan(m3.fxLines);
    expect(m3.fxStrokePaths).toBeGreaterThan(m1.fxStrokePaths);

    // Ground hazard layer (incense_burner): T3 adds golden seal ring, T4 adds 8-way compass ticks + core star
    expect(m3.hazardStrokeCircles).toBeGreaterThan(m1.hazardStrokeCircles);
    expect(m4.hazardLines).toBeGreaterThan(m3.hazardLines);
  });

  it('supports optional T3/T4 harmonic accents in SynthAudio while remaining backward-compatible with zero-arg calls', () => {
    const createCountedOscAudio = () => {
      let oscCount = 0;
      const oscFreqs: number[] = [];
      const makeParam = (onSet?: (v: number) => void) => ({
        value: 0,
        setValueAtTime(v: number) {
          onSet?.(v);
        },
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
        setTargetAtTime() {},
      });
      const fakeCtx = {
        currentTime: 10,
        state: 'running',
        sampleRate: 44100,
        destination: {},
        resume: () => Promise.resolve(),
        close: () => Promise.resolve(),
        createGain: () => ({ gain: makeParam(), connect() {} }),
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
          start() {},
          stop() {},
        }),
        createOscillator: () => {
          oscCount += 1;
          return {
            type: 'sine',
            frequency: makeParam((v) => oscFreqs.push(v)),
            connect() {},
            start() {},
            stop() {},
          };
        },
      };

      const audio = new SynthAudio();
      const internal = audio as unknown as {
        ctx: unknown;
        masterGain: unknown;
        noiseBuffer: unknown;
      };
      internal.ctx = fakeCtx;
      internal.masterGain = { gain: makeParam(), connect() {} };
      internal.noiseBuffer = { getChannelData: () => new Float32Array(64) };
      return {
        audio,
        advanceTime(sec: number) {
          fakeCtx.currentTime += sec;
        },
        getOscCount: () => oscCount,
        getOscFreqs: () => oscFreqs.slice(),
        resetOscCount: () => {
          oscCount = 0;
          oscFreqs.length = 0;
        },
      };
    };

    const harness = createCountedOscAudio();
    // Zero-arg legacy calls stay 100% safe
    harness.audio.playBrushSlash();
    harness.audio.playTalismanDart();
    harness.audio.playLanternFlame();
    harness.audio.playInkBolt();
    harness.audio.playBronzeBell();
    harness.audio.playUmbrellaParry();
    harness.audio.playAbacusBead();
    harness.audio.playIncenseDrop();

    // T1 brush slash uses 0 oscillators (pure bandpass noise)
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.playBrushSlash(1);
    const t1Osc = harness.getOscCount();

    // T3 adds subtle pentatonic fifth shimmer (+1 osc)
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.playBrushSlash(3);
    const t3Osc = harness.getOscCount();

    // T4 adds crystalline octave + fifth shimmer (+2 oscs)
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.playBrushSlash(4);
    const t4Osc = harness.getOscCount();

    expect(t1Osc).toBe(0);
    expect(t3Osc).toBe(1);
    expect(t4Osc).toBe(2);

    // handleEvents forwards optional weaponTiers without breaking 1-arg callers
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.handleEvents(
      [
        {
          type: 'weapon_fired',
          tick: 12,
          weaponId: 'brush_edge',
          x: 400,
          y: 300,
          targetX: 460,
          targetY: 300,
        },
      ],
      { brush_edge: 4 },
    );
    expect(harness.getOscCount()).toBe(2);

    // [Audit P1-4] handleShockwaves MUST NOT double-fire bronze_bell chime (playBronzeBell owns its 587.33Hz harmonic)
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.handleShockwaves([
      {
        id: 901,
        kind: 'bronze_bell',
        weaponTier: 4,
        x: 400,
        y: 300,
        radius: 150,
        timer: 0.3,
        duration: 0.36,
      },
    ]);
    expect(harness.getOscCount()).toBe(0);

    // [Audit P1-4] handleShockwaves triggers T4 ember_blast chime at lantern_flame pitch (440Hz -> 660Hz fifth + 880Hz octave)
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.handleShockwaves([
      {
        id: 902,
        kind: 'ember_blast',
        weaponTier: 4,
        x: 400,
        y: 300,
        radius: 110,
        timer: 0.3,
        duration: 0.32,
      },
    ]);
    expect(harness.getOscCount()).toBe(2);
    expect(harness.getOscFreqs()).toContain(660);
    expect(harness.getOscFreqs()).toContain(880);

    // [Audit P1-4] handleEvents before handleShockwaves preserves primary weapon harmonic pitch (e.g. paper_umbrella 880Hz -> 1320Hz)
    harness.advanceTime(1);
    harness.resetOscCount();
    harness.audio.handleEvents(
      [
        {
          type: 'weapon_fired',
          tick: 24,
          weaponId: 'paper_umbrella',
          x: 400,
          y: 300,
          targetX: 460,
          targetY: 300,
        },
      ],
      { paper_umbrella: 4 },
    );
    harness.audio.handleShockwaves([
      {
        id: 903,
        kind: 'ember_blast',
        weaponTier: 4,
        x: 400,
        y: 300,
        radius: 110,
        timer: 0.3,
        duration: 0.32,
      },
    ]);
    expect(harness.getOscFreqs()).toContain(1320);
    expect(harness.getOscFreqs()).not.toContain(660);

    harness.audio.destroy();
  });

  it('Audit P1-2: keeps enemy danger projectiles above fxGraphics (depth 15.5 > 15) across pool reuse, frustum-culls off-screen T4 FX, and caps T4 outer rings above 32 on-screen shots', () => {
    const { scene, graphicsList, images } = createInstrumentedScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const fxG = graphicsList.find((g) => g.depth === 15)!;
    const hazardG = graphicsList.find((g) => g.depth === 5.5)!;
    expect(fxG).toBeDefined();
    expect(hazardG).toBeDefined();

    const makeProj = (
      id: number,
      owner: 'player' | 'enemy',
      x: number,
      y: number,
      vx: number,
      weaponId?: 'talisman_dart',
      weaponTier?: WeaponTier,
    ): ProjectileEntity => ({
      id,
      owner,
      ...(weaponId ? { weaponId } : {}),
      ...(weaponTier ? { weaponTier } : {}),
      x,
      y,
      vx,
      vy: 0,
      radius: owner === 'enemy' ? 7 : 5,
      damage: owner === 'enemy' ? 14 : 30,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 1,
      maxLifetime: 1,
      knockback: 40,
      critChance: 0,
      critMult: 1.5,
      hitIds: [],
    });

    // 1) Enemy danger projectile renders at depth 15.5 (> fxGraphics depth 15), player projectile stays at depth 14
    renderer.render(
      makeBaseSnapshot({
        player: { ...makeBaseSnapshot().player, x: 640, y: 360 },
        projectiles: [
          makeProj(1001, 'enemy', 680, 360, -180),
          makeProj(1002, 'player', 620, 360, 420, 'talisman_dart', 4),
        ],
      }),
      1 / 60,
    );
    const enemyImg = images.find((im) => im.visible && im.texture.key === 'proj_enemy');
    const playerImg = images.find((im) => im.visible && im.texture.key === 'proj_dart');
    expect(enemyImg?.depth).toBe(15.5);
    expect(playerImg?.depth).toBe(14);
    expect(enemyImg!.depth).toBeGreaterThan(fxG.depth);

    // Return both sprites to pool, then spawn an enemy projectile that reuses a pooled player sprite -> depth MUST update to 15.5
    renderer.render(
      makeBaseSnapshot({
        player: { ...makeBaseSnapshot().player, x: 640, y: 360 },
        projectiles: [],
      }),
      1 / 60,
    );
    renderer.render(
      makeBaseSnapshot({
        player: { ...makeBaseSnapshot().player, x: 640, y: 360 },
        projectiles: [makeProj(1003, 'enemy', 680, 360, -180)],
      }),
      1 / 60,
    );
    const reusedEnemy = images.find((im) => im.visible && im.texture.key === 'proj_enemy');
    expect(reusedEnemy?.depth).toBe(15.5);

    // 2) Off-screen T4 projectiles & T4 incense_burner hazards are frustum-culled (zero extra FX strokes)
    renderer.render(
      makeBaseSnapshot({
        player: { ...makeBaseSnapshot().player, x: 200, y: 200 },
        projectiles: Array.from({ length: 40 }, (_, idx) =>
          makeProj(2000 + idx, 'player', 1550, 1150, 300, 'talisman_dart', 4),
        ),
        hazards: [
          {
            id: 2500,
            kind: 'incense_smoke',
            weaponId: 'incense_burner',
            weaponTier: 4,
            x: 1550,
            y: 1150,
            radius: 90,
            timer: 3,
            duration: 4,
            tickInterval: 0.4,
            tickAccum: 0,
            damagePerTick: 10,
            slowFactor: 0.65,
            critChance: 0,
            critMult: 1.5,
            element: 'ember',
          },
        ],
      }),
      1 / 60,
    );
    const offScreenFxLines = fxG.lineBetweenCount;
    const offScreenHazardCircles = hazardG.strokeCircleCount;

    // 3) >32 on-screen T4 projectiles shed outer strokeCircle cleanly (cap at <= 32 projectile strokeCircles)
    renderer.render(
      makeBaseSnapshot({
        player: { ...makeBaseSnapshot().player, x: 640, y: 360 },
        projectiles: Array.from({ length: 50 }, (_, idx) =>
          makeProj(
            3000 + idx,
            'player',
            500 + (idx % 10) * 28,
            300 + Math.floor(idx / 10) * 24,
            300,
            'talisman_dart',
            4,
          ),
        ),
      }),
      1 / 60,
    );
    expect(offScreenFxLines).toBe(0);
    expect(offScreenHazardCircles).toBe(0);
    expect(fxG.lineBetweenCount).toBeGreaterThan(200);
    expect(fxG.strokeCircleCount).toBeLessThanOrEqual(32);

    renderer.destroy();
  });

  it('exposes CombatSim.getOwnedItemIds() in O(1) without allocating across applyShopSnapshot() and reset()', () => {
    const sim = new CombatSim({ seed: 'owned-items-tab-wiring', walkerId: 'lantern_bearer' });
    expect(sim.getOwnedItemIds()).toEqual([]);

    const shopSnap = sim.getShopPlayerSnapshot();
    sim.applyShopSnapshot({
      ...shopSnap,
      ownedItemIds: ['item_jade_fan_pouch', 'item_obsidian_bead', 'item_jade_fan_pouch'],
    });

    const refA = sim.getOwnedItemIds();
    const refB = sim.getOwnedItemIds();
    expect(refA).toBe(refB);
    expect(refA).toEqual(['item_jade_fan_pouch', 'item_obsidian_bead', 'item_jade_fan_pouch']);

    sim.reset();
    expect(sim.getOwnedItemIds()).toEqual([]);
  });
});
