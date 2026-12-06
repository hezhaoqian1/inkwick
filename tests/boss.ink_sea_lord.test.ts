import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  type Card,
  type CardCastContext,
  type CardEnginePort,
  type ElementType,
  type InputFrame,
  type ScoreBreakdown,
  type SimEvent,
  type WeaponInstance,
} from '../src/sim/contracts';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  getNightDurationSec,
  getNightWaveSpec,
  INK_SEA_LORD_BASE_SPEED,
  INK_SEA_LORD_EROSION_INTERVAL_SEC,
  INK_SEA_LORD_EXPOSE_DAMAGE_MULT,
  INK_SEA_LORD_EXPOSE_DURATION_SEC,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_INSET_P1,
  INK_SEA_LORD_INSET_P2,
  INK_SEA_LORD_INSET_P3,
  INK_SEA_LORD_KILL_INK_DROPS,
  INK_SEA_LORD_MAX_ESCORT_MINIONS,
  INK_SEA_LORD_MAX_HP,
  INK_SEA_LORD_MAX_PHASES,
  INK_SEA_LORD_NAME_ZH,
  INK_SEA_LORD_NIGHT,
  INK_SEA_LORD_PHASE2_HP_FRAC,
  INK_SEA_LORD_PHASE3_HP_FRAC,
  INK_SEA_LORD_PHASE_TRANSITION_SEC,
  INK_SEA_LORD_RADIUS,
  INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  INK_SEA_LORD_SPAWN_TICK,
  INK_SEA_LORD_SPAWN_X_OFFSET,
  INK_SEA_LORD_SPAWN_Y,
  INK_SEA_LORD_TIDE_ZONE_RADIUS,
  INK_SEA_LORD_TRANSITION_RESCUE_SPEED,
  INK_SEA_LORD_VICTORY_BUFFER_SEC,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_NIGHT,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_NIGHT,
} from '../src/sim/combat';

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

function makeWeapon(
  id: WeaponInstance['id'],
  tier: WeaponInstance['tier'] = 1,
): WeaponInstance {
  return { id, tier, cooldownRemaining: 0 };
}

function makeCard(id: string, element: ElementType, rank: number): Card {
  return { id, element, rank, seal: 'none' };
}

function makeBreakdown(overrides: Partial<ScoreBreakdown> = {}): ScoreBreakdown {
  return {
    handType: 'pair',
    playedCardIds: ['i1', 'i2'],
    scoringCardIds: ['i1', 'i2'],
    baseChips: 25,
    baseMult: 2,
    finalChips: 40,
    finalMult: 2,
    finalScore: 80,
    primaryElement: 'ember',
    fusionType: null,
    steps: [],
    retriggerCount: 0,
    shatteredCardIds: [],
    returnedCardIds: [],
    bonusDrawCount: 0,
    inkDropDelta: 0,
    ...overrides,
  };
}

function createMockSpellEngine(initialBreakdown: ScoreBreakdown) {
  let nextBreakdown = initialBreakdown;
  let cooldown = 0;
  const hand: Card[] = [
    makeCard('i1', 'ember', 10),
    makeCard('i2', 'frost', 10),
    makeCard('i3', 'thunder', 9),
    makeCard('i4', 'shadow', 9),
    makeCard('i5', 'ember', 8),
  ];

  const engine: CardEnginePort = {
    getHand: () => hand,
    getDrawPileCount: () => 30,
    getDiscardPileCount: () => 0,
    getCastCooldownRemaining: () => cooldown,
    getDrawProgress: () => 0,
    tick: (dt) => {
      cooldown = Math.max(0, cooldown - dt);
      return {};
    },
    drawCards: () => ({ drawn: [], burnedOut: [] }),
    cast: (indices, _ctx: CardCastContext) => {
      if (cooldown > 0 || indices.length === 0) return null;
      cooldown = 1.0;
      return nextBreakdown;
    },
  };

  return {
    engine,
    setNextBreakdown(bd: ScoreBreakdown) {
      nextBreakdown = bd;
    },
    setCooldown(sec: number) {
      cooldown = sec;
    },
  };
}

function stepAndCollect(
  sim: CombatSim,
  ticks: number,
  input: InputFrame = IDLE,
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    sim.step(input);
    events.push(...sim.events.drain());
  }
  return events;
}

function hitBossWithBolt(sim: CombatSim, x: number, y: number, damage: number): SimEvent[] {
  sim.spawnProjectile({
    owner: 'player',
    weaponId: 'ink_bolt',
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 18,
    damage,
    pierceLeft: 0,
    bouncesLeft: 0,
    lifetime: 0.5,
    maxLifetime: 0.5,
    knockback: 0,
    critChance: 0,
    critMult: 1,
  });
  return stepAndCollect(sim, 1);
}

function pushBossToPhaseAndFinishTransition(
  sim: CombatSim,
  targetPhase: 2 | 3,
): void {
  const transitionTicks = Math.ceil(INK_SEA_LORD_PHASE_TRANSITION_SEC * 60) + 2;
  while ((sim.getSnapshot().boss?.phase ?? 0) < targetPhase) {
    const snap = sim.getSnapshot();
    const bEnt = snap.enemies.find((e) => e.id === snap.boss?.enemyId);
    expect(bEnt).toBeDefined();
    hitBossWithBolt(sim, bEnt!.x, bEnt!.y, 350_000);
    if ((sim.getSnapshot().boss?.phaseTransitionTimer ?? 0) > 0) {
      stepAndCollect(sim, transitionTicks);
    }
  }
  expect(sim.getSnapshot().boss?.phase).toBe(targetPhase);
  expect(sim.getSnapshot().boss?.phaseTransitionTimer).toBe(0);
}

function createStubScene(width = 1280, height = 720) {
  const texts: Array<{ text: string; visible: boolean }> = [];
  const graphicsList: Array<{
    clearCount: number;
    drawOps: number;
    lineOps: number;
    triangleOps: number;
    depth: number;
    visible: boolean;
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
      setOrigin() { return img; },
      setDepth(d?: number) { if (typeof d === 'number') img.depth = d; return img; },
      setBlendMode() { return img; },
      setScale(sx: number, sy?: number) { img.scaleX = sx; img.scaleY = sy ?? sx; return img; },
      setAlpha(a: number) { img.alpha = a; return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setDisplaySize() { return img; },
      setScrollFactor() { return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setRotation(r: number) { img.rotation = r; return img; },
      setTint(t: number) { img.tint = t; img.isTinted = true; return img; },
      setTintFill(t: number) { img.tint = t; img.isTinted = true; return img; },
      clearTint() { img.tint = 0xffffff; img.isTinted = false; return img; },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      destroy() {},
    };
    return img;
  };

  const makeGraphics = () => {
    const g = {
      clearCount: 0,
      drawOps: 0,
      lineOps: 0,
      triangleOps: 0,
      depth: 0,
      visible: true,
      lineColors: [] as number[],
      fillColors: [] as number[],
      clear() { g.clearCount += 1; g.lineColors.length = 0; g.fillColors.length = 0; return g; },
      setDepth(d?: number) { if (typeof d === 'number') g.depth = d; return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      fillStyle(color?: number) { if (typeof color === 'number') g.fillColors.push(color); return g; },
      fillRect() { g.drawOps += 1; return g; },
      fillRoundedRect() { g.drawOps += 1; return g; },
      fillCircle() { g.drawOps += 1; return g; },
      fillEllipse() { g.drawOps += 1; return g; },
      fillTriangle() { g.drawOps += 1; g.triangleOps += 1; return g; },
      lineStyle(_w?: number, color?: number) { if (typeof color === 'number') g.lineColors.push(color); return g; },
      strokeRect() { g.drawOps += 1; return g; },
      strokeRoundedRect() { g.drawOps += 1; return g; },
      strokeCircle() { g.drawOps += 1; return g; },
      lineBetween() { g.drawOps += 1; g.lineOps += 1; return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { g.drawOps += 1; return g; },
      fillPath() { g.drawOps += 1; return g; },
      destroy() {},
    };
    graphicsList.push(g);
    return g;
  };

  const makeText = (_x: number, _y: number, text: string) => {
    const t = {
      text,
      visible: true,
      width: text.length * 10,
      style: { color: '#000', stroke: '#fff', strokeThickness: 0 },
      setText(v: string) { t.text = v; t.width = v.length * 10; return t; },
      setColor(c: string) { t.style.color = c; return t; },
      setStroke(c: string, th: number) { t.style.stroke = c; t.style.strokeThickness = th; return t; },
      updateText() { return t; },
      setFontFamily() { return t; },
      setFontSize() { return t; },
      setOrigin() { return t; },
      setDepth() { return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition() { return t; },
      setScale() { return t; },
      setAlpha() { return t; },
      destroy() {},
    };
    texts.push(t);
    return t;
  };

  const makeContainer = (_x: number, _y: number) => {
    const c = {
      y: 0,
      visible: true,
      setScrollFactor() { return c; },
      setDepth() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition() { return c; },
      setRotation() { return c; },
      setY(ny: number) { c.y = ny; return c; },
      add() { return c; },
      destroy() {},
    };
    return c;
  };

  const scene = {
    scale: { width, height },
    cameras: {
      main: {
        width,
        height,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        setBounds() {},
      },
    },
    add: {
      rectangle: (x: number, y: number) => makeImage(x, y, 'rect'),
      tileSprite: (x: number, y: number, _w: number, _h: number, k: string) => makeImage(x, y, k),
      image: (x: number, y: number, k: string) => makeImage(x, y, k),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string) => makeText(x, y, txt),
      container: (x: number, y: number) => makeContainer(x, y),
    },
  };

  return { scene, texts, graphicsList };
}

describe('M2c Night 20 Three-Phase Final Boss — Ink Sea Lord (墨海之主)', () => {
  it('auto-spawns Ink Sea Lord on Night 20 tick 30 with 600,000 HP, 3 phases, unobstructed 1280x720 viewport spawn, and skips placeholder vanguards', () => {
    expect(INK_SEA_LORD_ID).toBe('ink_sea_lord');
    expect(INK_SEA_LORD_NAME_ZH).toBe('墨海之主');
    expect(INK_SEA_LORD_NIGHT).toBe(20);
    expect(INK_SEA_LORD_MAX_HP).toBe(600_000);
    expect(INK_SEA_LORD_MAX_PHASES).toBe(3);
    expect(INK_SEA_LORD_PHASE2_HP_FRAC).toBeCloseTo(2 / 3, 6);
    expect(INK_SEA_LORD_PHASE3_HP_FRAC).toBeCloseTo(1 / 3, 6);
    expect(INK_SEA_LORD_SINGLE_HIT_CAP_FRAC).toBe(0.35);
    expect(INK_SEA_LORD_RADIUS).toBe(72);
    expect(INK_SEA_LORD_BASE_SPEED).toBe(92);
    expect(INK_SEA_LORD_SPAWN_X_OFFSET).toBe(285);
    expect(INK_SEA_LORD_SPAWN_Y).toBe(560);
    expect(INK_SEA_LORD_PHASE_TRANSITION_SEC).toBe(1.35);
    expect(INK_SEA_LORD_SPAWN_TICK).toBe(30);
    expect(INK_SEA_LORD_KILL_INK_DROPS).toBe(200);
    expect(INK_SEA_LORD_VICTORY_BUFFER_SEC).toBe(1.5);
    expect(INK_SEA_LORD_MAX_ESCORT_MINIONS).toBe(16);
    expect(INK_SEA_LORD_TIDE_ZONE_RADIUS).toBe(130);

    const spec20 = getNightWaveSpec(INK_SEA_LORD_NIGHT);
    expect(spec20.isBossNight).toBe(true);
    expect(spec20.bossId).toBe(INK_SEA_LORD_ID);
    expect(spec20.maxActiveEnemies).toBe(36);
    expect(spec20.vanguards.length).toBeGreaterThanOrEqual(1);
    // N1-N19 remain untouched
    expect(getNightWaveSpec(7).bossId).toBe(PAPER_JUDGE_ID);
    expect(getNightWaveSpec(14).bossId).toBe(THOUSAND_LANTERNS_ID);
    expect(getNightWaveSpec(19).bossId).toBeUndefined();

    const sim = new CombatSim({
      seed: 'boss-n20-spawn',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const startEv = sim.events.drain().find((e) => e.type === 'night_started');
    expect(startEv).toBeDefined();
    if (startEv?.type === 'night_started') {
      expect(startEv.night).toBe(20);
      expect(startEv.durationSec).toBe(getNightDurationSec(20));
      expect(startEv.isBossNight).toBe(true);
    }

    // Ticks 1..29: Boss has not entered yet
    stepAndCollect(sim, INK_SEA_LORD_SPAWN_TICK - 1);
    expect(sim.getSnapshot().boss).toBeNull();

    // Tick 30 (0.5s @ 60Hz): Ink Sea Lord spawns cleanly
    stepAndCollect(sim, 1);
    const snap30 = sim.getSnapshot();
    expect(snap30.boss).not.toBeNull();
    expect(snap30.boss!.bossId).toBe(INK_SEA_LORD_ID);
    expect(snap30.boss!.nameZh).toBe(INK_SEA_LORD_NAME_ZH);
    expect(snap30.boss!.hp).toBe(600_000);
    expect(snap30.boss!.maxHp).toBe(600_000);
    expect(snap30.boss!.phase).toBe(1);
    expect(snap30.boss!.maxPhases).toBe(3);
    expect(snap30.boss!.phaseTransitionTimer).toBe(0);
    // Boss spawns during updateSpawning() on tick 30 and advances 1 tick (75 px/s * 1/60s = 1.25px) from 0
    expect(snap30.boss!.inkSeaInset).toBeCloseTo(1.25, 4);
    expect(snap30.boss!.inkSeaTargetInset).toBe(INK_SEA_LORD_INSET_P1);

    const bossEntity = snap30.enemies.find((e) => e.id === snap30.boss!.enemyId);
    expect(bossEntity).toBeDefined();
    expect(bossEntity!.kind).toBe(INK_SEA_LORD_ID);
    expect(bossEntity!.isBoss).toBe(true);
    expect(bossEntity!.elite).toBe(true);
    expect(bossEntity!.radius).toBe(INK_SEA_LORD_RADIUS);

    // Unobstructed 1280x720 viewport regression check centered on player (800, 600)
    const screenX = 640 + (bossEntity!.x - snap30.player.x);
    const screenY = 360 + (bossEntity!.y - snap30.player.y);
    expect(screenY - bossEntity!.radius).toBeGreaterThanOrEqual(180);
    expect(screenY + bossEntity!.radius).toBeLessThanOrEqual(506);
    expect(screenX + bossEntity!.radius).toBeLessThanOrEqual(1200);
    expect(screenX - bossEntity!.radius).toBeGreaterThanOrEqual(80);

    // Advance past Night 20 placeholder vanguard trigger (0.14 * 60s = 8.4s = 504 ticks)
    stepAndCollect(sim, 560);
    expect(sim.getSnapshot().enemies.some((e) => e.isVanguard === true)).toBe(false);
    expect(sim.getSnapshot().boss?.bossId).toBe(INK_SEA_LORD_ID);
  });

  it('enforces 35% (210,000) single-hit / same-tick cap (5-Thunder & 5-Ember) and dual HP locks (400,000 -> Phase 2, 200,000 -> Phase 3) with 1.35s invuln & CC immunity without phase skipping', () => {
    const singleHitCap = Math.floor(INK_SEA_LORD_MAX_HP * INK_SEA_LORD_SINGLE_HIT_CAP_FRAC);
    const phase2Floor = Math.round(INK_SEA_LORD_MAX_HP * INK_SEA_LORD_PHASE2_HP_FRAC);
    const phase3Floor = Math.round(INK_SEA_LORD_MAX_HP * INK_SEA_LORD_PHASE3_HP_FRAC);
    expect(singleHitCap).toBe(210_000);
    expect(phase2Floor).toBe(400_000);
    expect(phase3Floor).toBe(200_000);

    const spellMock = createMockSpellEngine(
      makeBreakdown({
        primaryElement: 'thunder',
        finalScore: 2_400_000,
        retriggerCount: 1,
        spellModifiers: {
          thunderBounceKeystone: true,
          chainBonus: 5,
          critChanceBonus: -10,
        },
      }),
    );
    const sim = new CombatSim({
      seed: 'boss-n20-phase-locks',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0, damagePct: 1.0 },
      cardEngine: spellMock.engine,
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 150, p.y);

    // 1) Moderate 150,000 hit stays Phase 1 (450,000 HP left, above 400,000 Phase 2 lock)
    const hit0 = hitBossWithBolt(sim, boss.x, boss.y, 150_000);
    expect(boss.hp).toBe(450_000);
    expect(sim.getSnapshot().boss!.phase).toBe(1);
    expect(hit0.some((e) => e.type === 'boss_phase_changed')).toBe(false);

    // 2) Massive 5-Thunder multi-bounce + retrigger cast from 450k MUST lock at EXACTLY 400,000 (Phase 2), never skip!
    const p2Evs = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    const phase2Evs = p2Evs.filter(
      (e): e is Extract<SimEvent, { type: 'boss_phase_changed' }> =>
        e.type === 'boss_phase_changed',
    );
    expect(phase2Evs).toHaveLength(1);
    expect(phase2Evs[0].bossId).toBe(INK_SEA_LORD_ID);
    expect(phase2Evs[0].phase).toBe(2);
    expect(boss.hp).toBe(phase2Floor);

    const snapP2Trans = sim.getSnapshot();
    expect(snapP2Trans.boss!.phase).toBe(2);
    expect(snapP2Trans.boss!.attackKind).toBe('phase_transition');
    expect(snapP2Trans.boss!.phaseTransitionTimer).toBeCloseTo(
      INK_SEA_LORD_PHASE_TRANSITION_SEC - 1 / 60,
      2,
    );
    expect(snapP2Trans.boss!.inkSeaTargetInset).toBe(INK_SEA_LORD_INSET_P2);
    expect(snapP2Trans.shockwaves.some((sw) => sw.kind === 'boss_phase_burst')).toBe(true);

    // 3) During 1.35s Phase 2 transition: invulnerable AND immune to freeze/slow
    spellMock.setCooldown(0);
    spellMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'frost',
        finalScore: 2_000_000,
      }),
    );
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 18,
      damage: 250_000,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    const invulnEvs = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    expect(
      invulnEvs.filter((e) => e.type === 'damage_dealt' && e.enemyId === boss.id),
    ).toHaveLength(0);
    expect(boss.hp).toBe(phase2Floor);
    expect(boss.frozenTimer).toBe(0);
    expect(boss.slowTimer).toBe(0);

    // Still transitioning at 1.25s (75 ticks total since trigger -> 73 more ticks here)
    stepAndCollect(sim, 73);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBeGreaterThan(0);

    // Finish remaining Phase 2 transition ticks
    stepAndCollect(sim, 10);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    // 4) Massive 5-Ember + 12 exploding mobs in Phase 2 MUST lock at EXACTLY 300,000 (Phase 3), never skip to death!
    spellMock.setCooldown(0);
    spellMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'ember',
        finalScore: 2_400_000,
        spellModifiers: {
          emberDetonateKeystone: true,
          critChanceBonus: -10,
          aoeRadiusMult: 1.0,
        },
      }),
    );
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const mob = sim.spawnEnemy('ink_spirit', boss.x + Math.cos(a) * 64, boss.y + Math.sin(a) * 64, false);
      mob.hp = 10;
      mob.maxHp = 2000;
    }
    const p3Evs = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    const phase3Evs = p3Evs.filter(
      (e): e is Extract<SimEvent, { type: 'boss_phase_changed' }> =>
        e.type === 'boss_phase_changed',
    );
    expect(phase3Evs).toHaveLength(1);
    expect(phase3Evs[0].bossId).toBe(INK_SEA_LORD_ID);
    expect(phase3Evs[0].phase).toBe(3);
    expect(boss.hp).toBe(phase3Floor);
    expect(boss.speed).toBe(108);
    expect(sim.getSnapshot().boss!.phase).toBe(3);
    expect(sim.getSnapshot().boss!.inkSeaTargetInset).toBe(INK_SEA_LORD_INSET_P3);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBeGreaterThan(1.3);

    // Phase 3 transition invuln & CC immunity
    spellMock.setCooldown(0);
    spellMock.setNextBreakdown(makeBreakdown({ primaryElement: 'frost', finalScore: 2_000_000 }));
    const p3Invuln = stepAndCollect(sim, 1, { moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(p3Invuln.filter((e) => e.type === 'damage_dealt' && e.enemyId === boss.id)).toHaveLength(0);
    expect(boss.hp).toBe(phase3Floor);
    expect(boss.frozenTimer).toBe(0);

    // Finish Phase 3 transition
    stepAndCollect(sim, 85);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    // 5) Exact 35% (315,000) single-cast same-tick cap verification (both 5-Thunder & 5-Ember + mobs)
    boss.hp = 500_000;
    spellMock.setCooldown(0);
    spellMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'thunder',
        finalScore: 2_400_000,
        retriggerCount: 1,
        spellModifiers: { thunderBounceKeystone: true, chainBonus: 5, critChanceBonus: -10 },
      }),
    );
    stepAndCollect(sim, 1, { moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(500_000 - boss.hp).toBe(singleHitCap);
    expect(boss.hp).toBe(290_000);

    // Reset boss HP to 500,000 and verify 5-Ember + 12 exploding mobs same-tick total is ALSO strictly capped at 315,000
    boss.hp = 500_000;
    spellMock.setCooldown(0);
    spellMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'ember',
        finalScore: 2_400_000,
        spellModifiers: { emberDetonateKeystone: true, critChanceBonus: -10, aoeRadiusMult: 1.0 },
      }),
    );
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const mob = sim.spawnEnemy('ink_spirit', boss.x + Math.cos(a) * 64, boss.y + Math.sin(a) * 64, false);
      mob.hp = 10;
      mob.maxHp = 2000;
    }
    stepAndCollect(sim, 1, { moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(500_000 - boss.hp).toBe(singleHitCap);
    expect(boss.hp).toBe(290_000);

    // Verify 5-Frost shatter + frozen bonus + nearby frozen mobs same-tick total is ALSO strictly capped at 315,000
    boss.hp = 500_000;
    boss.frozenTimer = 0.3;
    spellMock.setCooldown(0);
    spellMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'frost',
        finalScore: 2_400_000,
        spellModifiers: {
          frostShatterKeystone: true,
          frozenTargetDamageMult: 1.5,
          critChanceBonus: -10,
          aoeRadiusMult: 1.0,
        },
      }),
    );
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const mob = sim.spawnEnemy('ink_spirit', boss.x + Math.cos(a) * 60, boss.y + Math.sin(a) * 60, false);
      mob.hp = 50_000;
      mob.maxHp = 50_000;
      mob.frozenTimer = 1.5;
    }
    stepAndCollect(sim, 1, { moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(500_000 - boss.hp).toBe(singleHitCap);
    expect(boss.hp).toBe(290_000);
  });

  it('encroaches arena edges via inkSeaInset (0 -> 90 -> 185 -> 270), applies bounded periodic erosion with dash i-frame immunity, keeps center safe, and clears immediately on Boss kill', () => {
    expect(INK_SEA_LORD_INSET_P1).toBe(90);
    expect(INK_SEA_LORD_INSET_P2).toBe(185);
    expect(INK_SEA_LORD_INSET_P3).toBe(270);
    expect(INK_SEA_LORD_EROSION_INTERVAL_SEC).toBe(0.65);

    // Verify guaranteed central safe clearance >= 1060x660 (excluding outer wallInset) at deepest Phase 3 inset
    expect(DEFAULT_ARENA_CONFIG.width - 2 * INK_SEA_LORD_INSET_P3).toBeGreaterThanOrEqual(1060);
    expect(DEFAULT_ARENA_CONFIG.height - 2 * INK_SEA_LORD_INSET_P3).toBeGreaterThanOrEqual(660);

    const sim = new CombatSim({
      seed: 'boss-n20-ink-sea',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player as { x: number; y: number; hp: number; invulnTimer: number };
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 285, p.y - 40);

    // 1) Phase 1 creeps smoothly from 0 -> 90px
    expect(sim.getSnapshot().boss!.inkSeaInset).toBe(0);
    expect(sim.getSnapshot().boss!.inkSeaTargetInset).toBe(90);
    stepAndCollect(sim, 20);
    const midP1 = sim.getSnapshot().boss!.inkSeaInset!;
    expect(midP1).toBeGreaterThan(0);
    expect(midP1).toBeLessThan(90);
    stepAndCollect(sim, 80);
    expect(sim.getSnapshot().boss!.inkSeaInset).toBeCloseTo(90, 4);

    // 2) Safe center player takes 0 ink erosion damage (isolate from boss/escorts)
    const stepIsolated = (ticks: number, moveInput: InputFrame = IDLE): SimEvent[] => {
      const evs: SimEvent[] = [];
      for (let t = 0; t < ticks; t++) {
        for (const en of sim.getSnapshot().enemies) {
          if (!en.isBoss) en.hp = 0;
        }
        // Keep boss away from player & pause boss attack timer so only ink sea erosion is measured
        boss.x = 1200;
        boss.y = 600;
        boss.aiState = 'chase';
        boss.aiTimer = 5;
        sim.step(moveInput);
        evs.push(...sim.events.drain());
      }
      return evs;
    };

    p.x = 800;
    p.y = 600;
    p.invulnTimer = 0;
    const centerEvs = stepIsolated(90);
    expect(centerEvs.filter((e) => e.type === 'player_damaged')).toHaveLength(0);

    // 3) Player standing inside Phase 1 outer ink band (< wallInset + 90 = 138) takes 18 dmg every 0.65s (~39 ticks) + gentle inward push
    p.x = 68;
    p.y = 600;
    p.invulnTimer = 0;
    const startX = p.x;
    const edgeP1Evs = stepIsolated(45);
    const dmgP1 = edgeP1Evs.filter(
      (e): e is Extract<SimEvent, { type: 'player_damaged' }> => e.type === 'player_damaged',
    );
    expect(dmgP1).toHaveLength(1);
    expect(dmgP1[0].amount).toBe(18);
    expect(p.x).toBeGreaterThan(startX); // Gentle inward push toward arena center

    // 4) Dash i-frame strictly avoids the 0.65s erosion tick!
    p.x = 800;
    stepIsolated(2); // Reset erosion timer cleanly
    p.x = 68;
    p.y = 600;
    p.invulnTimer = 0;
    const preDashEvs = stepIsolated(35); // 0.583s into 0.65s cycle
    expect(preDashEvs.filter((e) => e.type === 'player_damaged')).toHaveLength(0);
    // Dash right across the 0.65s tick (0.15s = 9 ticks invuln covers ticks 36..44)
    const dashTickEvs = stepIsolated(1, { moveX: 0, moveY: 1, dash: true });
    const postDashEvs = stepIsolated(8, IDLE);
    expect(
      [...dashTickEvs, ...postDashEvs].filter((e) => e.type === 'player_damaged'),
    ).toHaveLength(0);

    // 5) Phase 2 advances smoothly 90 -> 185px, zero erosion during transition, then 22 dmg per 0.65s
    p.x = 68;
    p.y = 600;
    p.invulnTimer = 0;
    hitBossWithBolt(sim, boss.x, boss.y, 350_000);
    expect(sim.getSnapshot().boss!.phase).toBe(2);
    expect(sim.getSnapshot().boss!.inkSeaTargetInset).toBe(185);
    // Mid-transition: inkSeaInset strictly advancing & player takes 0 erosion damage during phaseTransitionTimer > 0
    const transEvs = stepAndCollect(sim, 25);
    expect(transEvs.filter((e) => e.type === 'player_damaged')).toHaveLength(0);
    const midP2 = sim.getSnapshot().boss!.inkSeaInset!;
    expect(midP2).toBeGreaterThan(90);
    expect(midP2).toBeLessThan(185);

    stepAndCollect(sim, 65);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);
    expect(sim.getSnapshot().boss!.inkSeaInset).toBeCloseTo(185, 4);

    p.x = 90;
    p.y = 600;
    p.invulnTimer = 0;
    const edgeP2Evs = stepIsolated(45);
    const dmgP2 = edgeP2Evs.filter(
      (e): e is Extract<SimEvent, { type: 'player_damaged' }> => e.type === 'player_damaged',
    );
    expect(dmgP2).toHaveLength(1);
    expect(dmgP2[0].amount).toBe(22);

    // 6) Phase 3 advances smoothly 185 -> 270px and deals 26 dmg per 0.65s
    pushBossToPhaseAndFinishTransition(sim, 3);
    expect(sim.getSnapshot().boss!.inkSeaInset).toBeCloseTo(270, 4);
    expect(sim.getSnapshot().boss!.inkSeaTargetInset).toBe(270);

    p.x = 800;
    stepIsolated(2);
    p.x = 120;
    p.y = 600;
    p.invulnTimer = 0;
    const edgeP3Evs = stepIsolated(45);
    const dmgP3 = edgeP3Evs.filter(
      (e): e is Extract<SimEvent, { type: 'player_damaged' }> => e.type === 'player_damaged',
    );
    expect(dmgP3).toHaveLength(1);
    expect(dmgP3[0].amount).toBe(26);

    // 7) Killing Ink Sea Lord IMMEDIATELY zeroes inkSeaInset & never erodes player during victory buffer
    boss.hp = 500;
    hitBossWithBolt(sim, boss.x, boss.y, 2000);
    expect(sim.getSnapshot().boss).toBeNull();
    const internal = sim as unknown as { inkSeaInset: number; inkSeaTargetInset: number };
    expect(internal.inkSeaInset).toBe(0);
    expect(internal.inkSeaTargetInset).toBe(0);
    p.x = 68;
    p.y = 600;
    const postKillEvs = stepAndCollect(sim, 50);
    expect(postKillEvs.filter((e) => e.type === 'player_damaged')).toHaveLength(0);
  });

  it('executes escalating 3-phase attack kit (abyss_tendril_cross, ink_tide_surge, ink_vortex_barrage, summon_minions) with parry, dash evade, 16-escort cap, and strict freeze pause', () => {
    // --- A) Phase 1 full cycle: 4-ray abyss_tendril_cross -> 3-zone ink_tide_surge -> summon_minions ---
    const simP1 = new CombatSim({
      seed: 'boss-n20-p1-kit',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    simP1.events.drain();
    const p1 = simP1.getSnapshot().player;
    simP1.spawnBoss(INK_SEA_LORD_ID, p1.x + 260, p1.y);

    let firstAimRef: unknown = null;
    let reusedAimRef = false;
    let sawP1Cross4 = false;
    let sawP1CrossFired = false;
    let sawP1Surge3 = false;
    let sawP1SurgeResidual = false;
    let sawP1Summon3 = false;

    for (let t = 0; t < 760; t++) {
      const prev = simP1.getSnapshot();
      const prevAtk = prev.boss?.attackKind ?? 'none';
      const prevBullets = prev.projectiles.filter((pr) => pr.owner === 'enemy').length;
      const prevEscorts = prev.enemies.filter((e) => !e.isBoss).length;

      simP1.step(IDLE);
      simP1.events.drain();
      const cur = simP1.getSnapshot();
      const b = cur.boss!;

      if (b.attackKind === 'abyss_tendril_cross' && b.aimLines.length === 4) {
        sawP1Cross4 = true;
        if (firstAimRef === null) firstAimRef = b.aimLines[0];
        else if (b.aimLines[0] === firstAimRef) reusedAimRef = true;
      }
      const curBullets = cur.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'abyss_tendril_cross' && b.attackKind === 'none' && curBullets - prevBullets >= 4) {
        sawP1CrossFired = true;
      }
      if (
        b.attackKind === 'ink_tide_surge' &&
        b.zones?.length === 3 &&
        b.zones.every((z) => z.radius === INK_SEA_LORD_TIDE_ZONE_RADIUS && !z.active)
      ) {
        sawP1Surge3 = true;
      }
      if (prevAtk === 'ink_tide_surge' && b.attackKind === 'none' && b.zones?.length === 3 && b.zones.every((z) => z.active)) {
        sawP1SurgeResidual = true;
      }
      const curEscorts = cur.enemies.filter((e) => !e.isBoss).length;
      if (prevAtk === 'summon_minions' && b.attackKind === 'none' && curEscorts - prevEscorts >= 3) {
        sawP1Summon3 = true;
        break;
      }
    }
    expect(sawP1Cross4).toBe(true);
    expect(reusedAimRef).toBe(true);
    expect(sawP1CrossFired).toBe(true);
    expect(sawP1Surge3).toBe(true);
    expect(sawP1SurgeResidual).toBe(true);
    expect(sawP1Summon3).toBe(true);

    // --- B) ink_tide_surge A/B: stationary takes single bounded hit, dash i-frame takes 0 damage ---
    const runSurgeDetonation = (withDash: boolean) => {
      const simS = new CombatSim({
        seed: 'boss-n20-surge-dash',
        night: INK_SEA_LORD_NIGHT,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
      });
      simS.events.drain();
      const ps = simS.getSnapshot().player;
      const bs = simS.spawnBoss(INK_SEA_LORD_ID, ps.x + 280, ps.y);
      bs.bossPatternIdx = 1; // ink_tide_surge
      bs.aiTimer = 0.04;

      let dashed = false;
      let sawDetonate = false;
      let dmgEvs: Array<Extract<SimEvent, { type: 'player_damaged' }>> = [];
      for (let t = 0; t < 140; t++) {
        const pre = simS.getSnapshot();
        for (const en of pre.enemies) {
          if (!en.isBoss) en.hp = 0;
        }
        const doDash =
          withDash &&
          !dashed &&
          pre.boss!.attackKind === 'ink_tide_surge' &&
          pre.boss!.attackTelegraphProgress >= 0.9;
        if (doDash) dashed = true;
        simS.step({ moveX: 0, moveY: 0, dash: doDash });
        const evs = simS.events.drain();
        const post = simS.getSnapshot();
        if (pre.boss!.attackKind === 'ink_tide_surge' && post.boss!.attackKind === 'none') {
          sawDetonate = true;
          dmgEvs = evs.filter(
            (e): e is Extract<SimEvent, { type: 'player_damaged' }> => e.type === 'player_damaged',
          );
          break;
        }
      }
      return { dashed, sawDetonate, dmgEvs };
    };
    const stood = runSurgeDetonation(false);
    expect(stood.sawDetonate).toBe(true);
    expect(stood.dmgEvs).toHaveLength(1);
    expect(stood.dmgEvs[0].amount).toBe(26);

    const evaded = runSurgeDetonation(true);
    expect(evaded.dashed).toBe(true);
    expect(evaded.sawDetonate).toBe(true);
    expect(evaded.dmgEvs).toHaveLength(0);

    // --- C) Escort summon cap strictly <= INK_SEA_LORD_MAX_ESCORT_MINIONS (16) ---
    const simCap = new CombatSim({
      seed: 'boss-n20-escort-cap',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    simCap.events.drain();
    const pc = simCap.getSnapshot().player;
    const bossCap = simCap.spawnBoss(INK_SEA_LORD_ID, pc.x + 260, pc.y);
    for (let k = 0; k < INK_SEA_LORD_MAX_ESCORT_MINIONS - 1; k++) {
      const m = simCap.spawnEnemy('ink_spirit', 400 + k * 24, 400, false);
      m.speed = 0;
    }
    bossCap.bossPatternIdx = 2; // summon_minions
    bossCap.aiTimer = 0.02;
    for (let t = 0; t < 90; t++) {
      const prevAtk = simCap.getSnapshot().boss?.attackKind ?? 'none';
      simCap.step(IDLE);
      simCap.events.drain();
      if (prevAtk === 'summon_minions' && simCap.getSnapshot().boss?.attackKind === 'none') break;
    }
    expect(simCap.getSnapshot().enemies.filter((e) => !e.isBoss && e.hp > 0)).toHaveLength(
      INK_SEA_LORD_MAX_ESCORT_MINIONS,
    );

    // --- D) Phase 2: 6-ray staggered abyss_tendril_cross (freeze pauses Wave 2 & keeps aimLines), 4-zone ink_tide_surge, 2-wave ink_vortex_barrage + umbrella parry ---
    const simP2 = new CombatSim({
      seed: 'boss-n20-p2-freeze',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [makeWeapon('paper_umbrella', 4)],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simP2.events.drain();
    const p2 = simP2.getSnapshot().player;
    const bossP2 = simP2.spawnBoss(INK_SEA_LORD_ID, p2.x + 260, p2.y);
    pushBossToPhaseAndFinishTransition(simP2, 2);

    let p2CrossWave1Fired = false;
    let sawP2Cross6Rays = false;
    for (let t = 0; t < 200; t++) {
      const prev = simP2.getSnapshot();
      const prevAtk = prev.boss?.attackKind ?? 'none';
      const prevB = prev.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'abyss_tendril_cross' && prev.boss!.aimLines.length === 6) {
        sawP2Cross6Rays = true;
      }
      simP2.step(IDLE);
      simP2.events.drain();
      const cur = simP2.getSnapshot();
      const curB = cur.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'abyss_tendril_cross' && cur.boss!.attackKind === 'none' && curB - prevB >= 6) {
        p2CrossWave1Fired = true;
        break;
      }
    }
    expect(sawP2Cross6Rays).toBe(true);
    expect(p2CrossWave1Fired).toBe(true);
    expect(simP2.getSnapshot().boss!.aimLines).toHaveLength(6);

    // Freeze Boss for 32 ticks (> Wave 2 delay): Wave 2 MUST pause and keep 6 aimLines visible!
    const bulletsBeforeFreeze = simP2.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
    for (let f = 0; f < 32; f++) {
      bossP2.frozenTimer = 0.35;
      simP2.step(IDLE);
      simP2.events.drain();
      expect(simP2.getSnapshot().boss!.aimLines).toHaveLength(6);
    }
    expect(
      simP2.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length,
    ).toBeLessThanOrEqual(bulletsBeforeFreeze);

    // Thaw -> Wave 2 fires cleanly!
    bossP2.frozenTimer = 0;
    let p2CrossWave2Fired = false;
    for (let t = 0; t < 45; t++) {
      const prevB = simP2.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      simP2.step(IDLE);
      simP2.events.drain();
      const curB = simP2.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (curB - prevB >= 6) {
        p2CrossWave2Fired = true;
        break;
      }
    }
    expect(p2CrossWave2Fired).toBe(true);

    // Continue Phase 2 cycle for 4-zone ink_tide_surge + 12-bullet 2-wave ink_vortex_barrage + umbrella parry
    let sawP2Surge4 = false;
    let sawP2VortexWave1 = false;
    let sawP2VortexWave2 = false;
    let sawUmbrellaParry = false;
    for (let t = 0; t < 650; t++) {
      const prev = simP2.getSnapshot();
      const prevAtk = prev.boss?.attackKind ?? 'none';
      const prevB = prev.projectiles.filter((pr) => pr.owner === 'enemy').length;

      simP2.step(IDLE);
      const evs = simP2.events.drain();
      const cur = simP2.getSnapshot();
      if (
        cur.projectiles.some((pr) => pr.owner === 'player' && pr.reflected === true) ||
        evs.some((e) => e.type === 'weapon_fired' && e.weaponId === 'paper_umbrella')
      ) {
        sawUmbrellaParry = true;
      }
      if (cur.boss!.attackKind === 'ink_tide_surge' && cur.boss!.zones?.length === 4) {
        sawP2Surge4 = true;
      }
      const curB = cur.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'ink_vortex_barrage' && cur.boss!.attackKind === 'none' && curB - prevB >= 10) {
        sawP2VortexWave1 = true;
      } else if (sawP2VortexWave1 && !sawP2VortexWave2 && curB - prevB >= 10) {
        sawP2VortexWave2 = true;
      }
      if (sawP2Surge4 && sawP2VortexWave1 && sawP2VortexWave2 && sawUmbrellaParry) break;
    }
    expect(sawP2Surge4).toBe(true);
    expect(sawP2VortexWave1).toBe(true);
    expect(sawP2VortexWave2).toBe(true);
    expect(sawUmbrellaParry).toBe(true);

    // --- E) Phase 3: 5-zone safe-clamped ink_tide_surge, 1.0s cooldown, 3-wave ink_vortex_barrage with freeze pause ---
    const simP3 = new CombatSim({
      seed: 'boss-n20-p3-vortex-freeze',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simP3.events.drain();
    const p3 = simP3.getSnapshot().player;
    const bossP3 = simP3.spawnBoss(INK_SEA_LORD_ID, p3.x + 260, p3.y);
    pushBossToPhaseAndFinishTransition(simP3, 3);

    let sawP3Surge5 = false;
    let sawP3Cooldown1s = false;
    let sawP3VortexWave1 = false;
    const safeMinX = DEFAULT_ARENA_CONFIG.wallInset + INK_SEA_LORD_INSET_P3;
    const safeMaxX = DEFAULT_ARENA_CONFIG.width - DEFAULT_ARENA_CONFIG.wallInset - INK_SEA_LORD_INSET_P3;
    const safeMinY = DEFAULT_ARENA_CONFIG.wallInset + INK_SEA_LORD_INSET_P3;
    const safeMaxY = DEFAULT_ARENA_CONFIG.height - DEFAULT_ARENA_CONFIG.wallInset - INK_SEA_LORD_INSET_P3;

    for (let t = 0; t < 420; t++) {
      const prev = simP3.getSnapshot();
      const prevAtk = prev.boss?.attackKind ?? 'none';
      const prevB = prev.projectiles.filter((pr) => pr.owner === 'enemy').length;

      simP3.step(IDLE);
      simP3.events.drain();
      const cur = simP3.getSnapshot();
      const b = cur.boss!;

      if (b.attackKind === 'ink_tide_surge' && b.zones?.length === 5) {
        sawP3Surge5 = true;
        for (const z of b.zones) {
          expect(z.x).toBeGreaterThanOrEqual(safeMinX);
          expect(z.x).toBeLessThanOrEqual(safeMaxX);
          expect(z.y).toBeGreaterThanOrEqual(safeMinY);
          expect(z.y).toBeLessThanOrEqual(safeMaxY);
        }
      }
      if (prevAtk === 'ink_tide_surge' && b.attackKind === 'none') {
        expect(bossP3.aiTimer).toBeCloseTo(1.0, 2);
        sawP3Cooldown1s = true;
      }
      const curB = cur.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'ink_vortex_barrage' && b.attackKind === 'none' && curB - prevB >= 10) {
        sawP3VortexWave1 = true;
        break;
      }
    }
    expect(sawP3Surge5).toBe(true);
    expect(sawP3Cooldown1s).toBe(true);
    expect(sawP3VortexWave1).toBe(true);

    // Freeze Boss right after Vortex Wave 1: remaining Waves 2 & 3 MUST stay paused!
    const preFreezeB = simP3.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
    for (let f = 0; f < 30; f++) {
      bossP3.frozenTimer = 0.35;
      simP3.step(IDLE);
      simP3.events.drain();
    }
    expect(
      simP3.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length,
    ).toBeLessThanOrEqual(preFreezeB);

    // Thaw -> Wave 2 AND Wave 3 both fire cleanly (2 more bursts of >=10 enemy bullets)!
    bossP3.frozenTimer = 0;
    let extraVortexWaves = 0;
    for (let t = 0; t < 80; t++) {
      const prevB = simP3.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      simP3.step(IDLE);
      simP3.events.drain();
      const curB = simP3.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (curB - prevB >= 10) {
        extraVortexWaves += 1;
        if (extraVortexWaves >= 2) break;
      }
    }
    expect(extraVortexWaves).toBe(2);
  });

  it('awards 200 magnetized ink drops on Night 20 Ink Sea Lord kill, clears hazards/bullets, and transitions to phase === victory (never shop) after 1.5s buffer', () => {
    const sim = new CombatSim({
      seed: 'boss-n20-victory-bounty',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 60,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0, pickupRange: 95 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 285, p.y);
    boss.bossPhase = 3;
    boss.bossPhaseLockUsed = true;
    boss.bossPhase3LockUsed = true;
    boss.hp = 500;

    // Active enemy bullet before kill
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x + 120,
      y: p.y,
      vx: -200,
      vy: 0,
      radius: 8,
      damage: 25,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      maxLifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    // Lethal hit
    const killEvs = hitBossWithBolt(sim, boss.x, boss.y, 2000);
    const killEv = killEvs.find(
      (e): e is Extract<SimEvent, { type: 'enemy_killed' }> =>
        e.type === 'enemy_killed' && e.kind === INK_SEA_LORD_ID,
    );
    expect(killEv).toBeDefined();
    expect(killEv!.elite).toBe(true);

    const postKill = sim.getSnapshot();
    expect(postKill.boss).toBeNull();
    expect(postKill.phase).toBe('combat');
    expect(postKill.projectiles.filter((pr) => pr.owner === 'enemy')).toHaveLength(0);
    expect(postKill.drops).toHaveLength(INK_SEA_LORD_KILL_INK_DROPS);
    expect(postKill.drops.every((d) => d.magnetized === true)).toBe(true);

    // Still in 1.5s victory buffer at 1.0s (60 ticks)
    stepAndCollect(sim, 60);
    expect(sim.getSnapshot().phase).toBe('combat');

    // Finish remaining 0.5s (+4 safety ticks) -> MUST enter 'victory', NEVER 'shop'!
    const clearEvs = stepAndCollect(sim, 34);
    const finalSnap = sim.getSnapshot();
    expect(finalSnap.phase).toBe('victory');
    expect(finalSnap.night).toBe(20);
    expect(finalSnap.drops).toHaveLength(0);
    expect(clearEvs.some((e) => e.type === 'night_cleared' && e.night === 20)).toBe(true);
    expect(finalSnap.inkDrops).toBe(
      INK_SEA_LORD_KILL_INK_DROPS + finalSnap.lastInterestEarned,
    );
  });

  it('maintains 100% bit-identical determinism across two independent runs & reset(), and reflects all Ink Sea Lord state in getStateHash()', () => {
    const createRun = () =>
      new CombatSim({
        seed: 'boss-n20-determinism-720',
        night: INK_SEA_LORD_NIGHT,
        startingStats: { maxHp: 50_000, damagePct: 180, critChance: 0.25 },
        startingWeapons: [
          makeWeapon('brush_edge', 4),
          makeWeapon('talisman_dart', 4),
          makeWeapon('paper_umbrella', 4),
          makeWeapon('abacus_bead', 4),
          makeWeapon('lantern_flame', 4),
        ],
      });

    const buildInput = (tick: number, handLen: number): InputFrame => {
      const seg = Math.floor(tick / 50) % 4;
      const moveX = seg === 0 ? 1 : seg === 2 ? -1 : 0;
      const moveY = seg === 1 ? -1 : seg === 3 ? 1 : 0;
      const dash = tick % 95 === 20;
      const castIndices = tick % 110 === 45 && handLen >= 2 ? [0, 1] : undefined;
      return { moveX, moveY, dash, castIndices };
    };

    const simA = createRun();
    const simB = createRun();
    expect(simA.events.drain()).toEqual(simB.events.drain());
    expect(simA.getStateHash()).toBe(simB.getStateHash());

    const runScript = (sim: CombatSim) => {
      const evs: SimEvent[] = [];
      const checkpoints: number[] = [];
      let sawActive = false;
      let sawInsetGrow = false;
      let sawZones = false;

      for (let tick = 0; tick < 720; tick++) {
        const frame = buildInput(tick, sim.getCardState().hand.length);
        sim.step(frame);
        evs.push(...sim.events.drain());
        const b = sim.getSnapshot().boss;
        if (b) {
          sawActive = true;
          if ((b.inkSeaInset ?? 0) > 10) sawInsetGrow = true;
          if ((b.zones?.length ?? 0) > 0) sawZones = true;
        }
        if (tick % 60 === 59) {
          checkpoints.push(sim.getStateHash());
        }
      }
      return {
        hash: sim.getStateHash(),
        rng: sim.rng.getState(),
        checkpoints,
        evs,
        boss: sim.getSnapshot().boss,
        sawActive,
        sawInsetGrow,
        sawZones,
      };
    };

    const resA = runScript(simA);
    const resB = runScript(simB);
    expect(resA.sawActive).toBe(true);
    expect(resA.sawInsetGrow).toBe(true);
    expect(resA.sawZones).toBe(true);
    expect(resA.checkpoints).toEqual(resB.checkpoints);
    expect(resA.hash).toBe(resB.hash);
    expect(resA.rng).toBe(resB.rng);
    expect(resA.evs).toEqual(resB.evs);
    expect(resA.boss).toEqual(resB.boss);

    // Reset & replay bit-for-bit identical
    simA.reset('boss-n20-determinism-720');
    expect(simA.events.drain().some((e) => e.type === 'night_started')).toBe(true);
    const resReset = runScript(simA);
    expect(resReset.checkpoints).toEqual(resA.checkpoints);
    expect(resReset.hash).toBe(resA.hash);
    expect(resReset.rng).toBe(resA.rng);
    expect(resReset.evs).toEqual(resA.evs);
    expect(resReset.boss).toEqual(resA.boss);

    // getStateHash() sensitivity for all Ink Sea Lord state fields
    const simHash = new CombatSim({
      seed: 'boss-n20-hash-sens',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const bossH = simHash.spawnBoss(INK_SEA_LORD_ID);
    let foundZones = false;
    for (let t = 0; t < 360; t++) {
      simHash.step(IDLE);
      simHash.events.drain();
      if ((simHash.getSnapshot().boss?.zones?.length ?? 0) > 0) {
        foundZones = true;
        break;
      }
    }
    expect(foundZones).toBe(true);

    const hBase = simHash.getStateHash();
    const internal = simHash as unknown as {
      inkSeaInset: number;
      inkSeaTargetInset: number;
      inkSeaTickAccum: number;
      inkCrossWave2Timer: number;
      inkVortexWaveTimer: number;
      inkVortexWavesRemaining: number;
      inkSeaZones: Array<{ progress: number }>;
    };

    const assertHashSensitive = (mutate: () => void, restore: () => void) => {
      mutate();
      expect(simHash.getStateHash()).not.toBe(hBase);
      restore();
      expect(simHash.getStateHash()).toBe(hBase);
    };

    const origInset = internal.inkSeaInset;
    assertHashSensitive(() => { internal.inkSeaInset = origInset + 5; }, () => { internal.inkSeaInset = origInset; });

    const origTarget = internal.inkSeaTargetInset;
    assertHashSensitive(() => { internal.inkSeaTargetInset = origTarget + 10; }, () => { internal.inkSeaTargetInset = origTarget; });

    const origTick = internal.inkSeaTickAccum;
    assertHashSensitive(() => { internal.inkSeaTickAccum = origTick + 0.2; }, () => { internal.inkSeaTickAccum = origTick; });

    const origP3Lock = bossH.bossPhase3LockUsed;
    assertHashSensitive(() => { bossH.bossPhase3LockUsed = !origP3Lock; }, () => { bossH.bossPhase3LockUsed = origP3Lock; });

    const origCrossW2 = internal.inkCrossWave2Timer;
    assertHashSensitive(() => { internal.inkCrossWave2Timer = origCrossW2 + 0.25; }, () => { internal.inkCrossWave2Timer = origCrossW2; });

    const origVortexT = internal.inkVortexWaveTimer;
    assertHashSensitive(() => { internal.inkVortexWaveTimer = origVortexT + 0.2; }, () => { internal.inkVortexWaveTimer = origVortexT; });

    const origVortexRem = internal.inkVortexWavesRemaining;
    assertHashSensitive(() => { internal.inkVortexWavesRemaining = origVortexRem + 1; }, () => { internal.inkVortexWavesRemaining = origVortexRem; });

    const origZoneProg = internal.inkSeaZones[0].progress;
    assertHashSensitive(() => { internal.inkSeaZones[0].progress = origZoneProg + 0.2; }, () => { internal.inkSeaZones[0].progress = origZoneProg; });
  });

  it('renders Ink Sea Lord vector leviathan, encroaching ink-sea boundary below player depth, and 一相/二相/三相 HUD with dual 33%/66% notches without affecting Paper Judge or Thousand Lantern Pavilion', () => {
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    const internalRenderer = renderer as unknown as {
      hazardGraphics: { depth: number; drawOps: number };
      playerSprite: { depth: number };
      bossInkSeaGraphics: { drawOps: number; visible: boolean; depth: number };
      bossPavilionGraphics: { drawOps: number; visible: boolean };
      bossBodySprite: { visible: boolean };
      bossHudBarGraphics: { clearCount: number; triangleOps: number };
    };

    // Depth safety: encroaching ink-sea hazard layer MUST stay strictly below playerSprite (12)
    expect(internalRenderer.hazardGraphics.depth).toBeLessThan(internalRenderer.playerSprite.depth);

    // 1) Night 20 Ink Sea Lord Phase 1 (一相)
    const sim20 = new CombatSim({
      seed: 'boss-n20-render',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim20.spawnBoss(INK_SEA_LORD_ID);
    stepAndCollect(sim20, 40); // Mid-encroach so both inkSeaInset > 0 and target preview dashed frame draw
    const snapP1 = sim20.getSnapshot();
    renderer.render(snapP1, 1 / 60, [], null);

    expect(texts.some((t) => t.text.includes('墨海之主') && t.text.includes('一相'))).toBe(true);
    expect(internalRenderer.bossInkSeaGraphics.visible).toBe(true);
    expect(internalRenderer.bossInkSeaGraphics.drawOps).toBeGreaterThan(20);
    expect(internalRenderer.bossPavilionGraphics.visible).toBe(false);
    expect(internalRenderer.bossBodySprite.visible).toBe(false);
    expect(internalRenderer.hazardGraphics.drawOps).toBeGreaterThan(10);
    // 3-phase Boss HP bar renders TWO phase divider triangle pips (33% & 66%)!
    expect(internalRenderer.bossHudBarGraphics.triangleOps).toBe(2);

    // Dirty-check: steady frames do not redundantly redraw Boss HUD bar
    const clearsBefore = internalRenderer.bossHudBarGraphics.clearCount;
    for (let f = 0; f < 8; f++) {
      renderer.render(snapP1, 1 / 60, [], null);
    }
    expect(internalRenderer.bossHudBarGraphics.clearCount).toBe(clearsBefore);

    // 2) Phase 2 (二相) & Phase 3 (三相) visual + HUD transitions
    pushBossToPhaseAndFinishTransition(sim20, 2);
    renderer.render(sim20.getSnapshot(), 1 / 60, [], null);
    expect(texts.some((t) => t.text.includes('墨海之主') && t.text.includes('二相'))).toBe(true);

    pushBossToPhaseAndFinishTransition(sim20, 3);
    renderer.render(sim20.getSnapshot(), 1 / 60, [], null);
    expect(texts.some((t) => t.text.includes('墨海之主') && t.text.includes('三相'))).toBe(true);

    // 3) Switching to Night 14 Thousand Lantern Pavilion cleanly hides bossInkSeaGraphics
    const sim14 = new CombatSim({
      seed: 'boss-n14-compat-render',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim14.spawnBoss(THOUSAND_LANTERNS_ID);
    renderer.render(sim14.getSnapshot(), 1 / 60, [], null);
    expect(texts.some((t) => t.text.includes('千灯阁') && t.text.includes('一重檐'))).toBe(true);
    expect(internalRenderer.bossInkSeaGraphics.visible).toBe(false);
    expect(internalRenderer.bossPavilionGraphics.visible).toBe(true);
    expect(internalRenderer.bossBodySprite.visible).toBe(false);

    // 4) Switching to Night 7 Paper Judge cleanly hides both vector boss layers
    const sim7 = new CombatSim({
      seed: 'boss-n7-compat-render',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim7.spawnBoss(PAPER_JUDGE_ID);
    renderer.render(sim7.getSnapshot(), 1 / 60, [], null);
    expect(texts.some((t) => t.text.includes('纸面判官') && t.text.includes('一阶'))).toBe(true);
    expect(internalRenderer.bossInkSeaGraphics.visible).toBe(false);
    expect(internalRenderer.bossPavilionGraphics.visible).toBe(false);
    expect(internalRenderer.bossBodySprite.visible).toBe(true);

    renderer.destroy();
  });

  it('emits dedicated ink_tide_surge shockwave on Night 20 detonation and routes Boss shockwave + Phase 3 gong audio cleanly', () => {
    // 1) Night 20 ink_tide_surge detonation emits dedicated 'ink_tide_surge' (never player 'ink_seal_pulse')
    const sim = new CombatSim({
      seed: 'boss-n20-tide-shockwave',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 285, p.y);
    boss.bossPatternIdx = 1; // ink_tide_surge
    boss.aiTimer = 0.04;

    let sawTideShockwave = false;
    let sawWrongSealPulse = false;
    for (let i = 0; i < 180; i++) {
      const pre = sim.getSnapshot();
      sim.step(IDLE);
      sim.events.drain();
      const post = sim.getSnapshot();
      if (pre.boss?.attackKind === 'ink_tide_surge' && post.boss?.attackKind === 'none') {
        sawTideShockwave = post.shockwaves.some((sw) => sw.kind === 'ink_tide_surge');
        sawWrongSealPulse = post.shockwaves.some((sw) => sw.kind === 'ink_seal_pulse');
        break;
      }
    }
    expect(sawTideShockwave).toBe(true);
    expect(sawWrongSealPulse).toBe(false);

    // 2) SynthAudio dispatches dedicated Boss shockwaves ('lantern_cinder_burst' & 'ink_tide_surge') without ink_seal false positives
    const audio = new SynthAudio();
    const cinderSpy = vi.spyOn(audio, 'playPavilionCinderBurst');
    const blastSpy = vi.spyOn(audio, 'playHeavyBlast');
    const inkSealSpy = vi.spyOn(audio, 'playInkSealPulse');
    const inkTideSpy = vi.spyOn(audio, 'playInkTideSurge');
    const bossGongSpy = vi.spyOn(audio, 'playBossPhaseGong');

    audio.handleShockwaves([
      {
        id: 501,
        kind: 'lantern_cinder_burst',
        x: 700,
        y: 500,
        radius: 108,
        timer: 0.42,
        duration: 0.42,
        element: 'ember',
      },
      {
        id: 502,
        kind: 'lantern_cinder_burst',
        x: 820,
        y: 500,
        radius: 108,
        timer: 0.42,
        duration: 0.42,
        element: 'ember',
      },
    ]);
    expect(cinderSpy).toHaveBeenCalledTimes(1);
    expect(blastSpy).toHaveBeenCalledTimes(0);
    expect(inkSealSpy).toHaveBeenCalledTimes(0);

    audio.handleShockwaves([
      {
        id: 601,
        kind: 'ink_tide_surge',
        x: 700,
        y: 500,
        radius: 112,
        timer: 0.44,
        duration: 0.44,
      },
      {
        id: 602,
        kind: 'ink_tide_surge',
        x: 840,
        y: 500,
        radius: 112,
        timer: 0.44,
        duration: 0.44,
      },
    ]);
    expect(inkTideSpy).toHaveBeenCalledTimes(1);
    expect(inkSealSpy).toHaveBeenCalledTimes(0);

    // 3) Phase-aware Boss transition gong: handleEvents forwards ev.phase (2 vs 3)
    audio.handleEvents([
      { type: 'boss_phase_changed', tick: 352, bossId: INK_SEA_LORD_ID, phase: 2 },
    ]);
    expect(bossGongSpy).toHaveBeenLastCalledWith(2);

    audio.handleEvents([
      { type: 'boss_phase_changed', tick: 814, bossId: INK_SEA_LORD_ID, phase: 3 },
    ]);
    expect(bossGongSpy).toHaveBeenLastCalledWith(3);

    // 4) Phase 3 abyssal gong synthesizes deeper double-strike (more oscillators than Phase 2) on mock AudioContext
    let oscCount = 0;
    let fakeTime = 1.0;
    const makeParam = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
    });
    const fakeCtx = {
      get currentTime() {
        return fakeTime;
      },
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: vi.fn(() => Promise.resolve()),
      close: vi.fn(() => Promise.resolve()),
      createOscillator: vi.fn(() => {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(),
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }),
      createGain: vi.fn(() => ({
        gain: makeParam(),
        connect: vi.fn(),
      })),
      createBiquadFilter: vi.fn(() => ({
        type: 'lowpass',
        frequency: makeParam(),
        Q: makeParam(),
        connect: vi.fn(),
      })),
      createBuffer: vi.fn(() => ({
        getChannelData: () => new Float32Array(44100),
      })),
      createBufferSource: vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      })),
    };
    const origAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = vi.fn(function MockAudioContext() {
      return fakeCtx;
    });
    try {
      const synthAudio = new SynthAudio();
      synthAudio.unlock();

      oscCount = 0;
      synthAudio.playBossPhaseGong(2);
      const p2Oscs = oscCount;
      expect(p2Oscs).toBeGreaterThanOrEqual(5);

      fakeTime = 3.0;
      oscCount = 0;
      synthAudio.playBossPhaseGong(3);
      const p3Oscs = oscCount;
      expect(p3Oscs).toBeGreaterThan(p2Oscs);

      fakeTime = 5.0;
      oscCount = 0;
      synthAudio.playInkTideSurge();
      expect(oscCount).toBeGreaterThanOrEqual(2);

      synthAudio.destroy();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = origAudioCtx;
    }
  });

  it('renders distinct Phase 1->2 & Phase 2->3 transition banners/HUD invuln tags, offscreen compass, cross tracking-to-lock escalation, and warm-gold summon sigils', () => {
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internalRenderer = renderer as unknown as {
      hazardGraphics: { lineOps: number; lineColors: number[]; fillColors: number[] };
      bossPhaseBannerGraphics: { visible: boolean; drawOps: number };
      bossPhaseBannerTitleText: { visible: boolean; text: string };
      bossPhaseBannerSubText: { visible: boolean; text: string };
      bossOffscreenGraphics: { visible: boolean; drawOps: number };
    };

    const sim = new CombatSim({
      seed: 'boss-n20-commit-a-visuals',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 285, p.y);

    // 1) Phase 1 steady: phase banner stays hidden
    stepAndCollect(sim, 5);
    renderer.render(sim.getSnapshot(), 1 / 60, [], null);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(false);
    expect(internalRenderer.bossPhaseBannerTitleText.visible).toBe(false);
    expect(internalRenderer.bossOffscreenGraphics.visible).toBe(false);

    // 2) Offscreen Ink Sea Lord activates offscreen compass
    const offSnap = sim.getSnapshot();
    const offBossEnt = offSnap.enemies.find((e) => e.id === boss.id)!;
    const origX = offBossEnt.x;
    offBossEnt.x = offSnap.player.x + 920;
    renderer.render(offSnap, 1 / 60, [], null);
    expect(internalRenderer.bossOffscreenGraphics.visible).toBe(true);
    expect(internalRenderer.bossOffscreenGraphics.drawOps).toBeGreaterThan(0);
    offBossEnt.x = origX;

    // 3) Phase 1 -> Phase 2 transition: HUD shows 二相破墨（免伤） + banner shows 「二相 · 裂纸破墨」
    hitBossWithBolt(sim, boss.x, boss.y, 350_000);
    stepAndCollect(sim, 12); // Mid-transition (~0.20s into 1.35s)
    const p2TransSnap = sim.getSnapshot();
    expect(p2TransSnap.boss?.phase).toBe(2);
    expect(p2TransSnap.boss?.phaseTransitionTimer).toBeGreaterThan(0);
    renderer.render(p2TransSnap, 1 / 60, [], null);
    expect(
      texts.some((t) => t.text === '灯魇 · 墨海之主 · 二相破墨（免伤）'),
    ).toBe(true);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(true);
    expect(internalRenderer.bossPhaseBannerTitleText.visible).toBe(true);
    expect(internalRenderer.bossPhaseBannerTitleText.text).toBe('「二相 · 裂纸破墨」');
    expect(internalRenderer.bossPhaseBannerSubText.text).toContain('双波连斩');

    // Finish P2 transition -> banner hides cleanly
    stepAndCollect(sim, Math.ceil(INK_SEA_LORD_PHASE_TRANSITION_SEC * 60) + 2);
    renderer.render(sim.getSnapshot(), 1 / 60, [], null);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(false);
    expect(internalRenderer.bossPhaseBannerTitleText.visible).toBe(false);

    // 4) Phase 2 -> Phase 3 transition: HUD shows 三相吞海（免伤） + banner shows 「三相 · 墨海吞天」
    hitBossWithBolt(sim, boss.x, boss.y, 350_000);
    stepAndCollect(sim, 12);
    const p3TransSnap = sim.getSnapshot();
    expect(p3TransSnap.boss?.phase).toBe(3);
    expect(p3TransSnap.boss?.phaseTransitionTimer).toBeGreaterThan(0);
    renderer.render(p3TransSnap, 1 / 60, [], null);
    expect(
      texts.some((t) => t.text === '灯魇 · 墨海之主 · 三相吞海（免伤）'),
    ).toBe(true);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(true);
    expect(internalRenderer.bossPhaseBannerTitleText.text).toBe('「三相 · 墨海吞天」');
    expect(internalRenderer.bossPhaseBannerSubText.text).toContain('三连发');

    // 5) Finish P3 transition & verify abyss_tendril_cross dashed (< 55%) vs locked (>= 55%) + summon_minions zero danger-red
    stepAndCollect(sim, Math.ceil(INK_SEA_LORD_PHASE_TRANSITION_SEC * 60) + 2);
    const p3ReadySnap = sim.getSnapshot();
    const baseAimLine = { x1: p.x - 320, y1: p.y, x2: p.x + 320, y2: p.y, progress: 0.3 };
    const trackingSnap = {
      ...p3ReadySnap,
      boss: {
        ...p3ReadySnap.boss!,
        attackKind: 'abyss_tendril_cross' as const,
        attackTelegraphProgress: 0.3,
        aimLines: [baseAimLine],
        inkSeaInset: p3ReadySnap.boss!.inkSeaTargetInset,
      },
    };
    const linesBeforeTrack = internalRenderer.hazardGraphics.lineOps;
    renderer.render(trackingSnap, 1 / 60, [], null);
    const trackingLines = internalRenderer.hazardGraphics.lineOps - linesBeforeTrack;

    const lockSnap = {
      ...p3ReadySnap,
      boss: {
        ...p3ReadySnap.boss!,
        attackKind: 'abyss_tendril_cross' as const,
        attackTelegraphProgress: 0.72,
        aimLines: [{ ...baseAimLine, progress: 0.72 }],
        inkSeaInset: p3ReadySnap.boss!.inkSeaTargetInset,
      },
    };
    const linesBeforeLock = internalRenderer.hazardGraphics.lineOps;
    renderer.render(lockSnap, 1 / 60, [], null);
    const lockedLines = internalRenderer.hazardGraphics.lineOps - linesBeforeLock;
    // Dashed tracking emits 9*2=18 dash segments per beam vs 3 solid stacked lines when locked
    expect(trackingLines).toBeGreaterThan(lockedLines);

    // Summon minions uses warm-gold & ink sigils only (zero danger-vermilion 0xc03024)
    const summonSnap = {
      ...p3ReadySnap,
      boss: {
        ...p3ReadySnap.boss!,
        attackKind: 'summon_minions' as const,
        attackTelegraphProgress: 0.5,
        aimLines: [],
        zones: [],
        inkSeaInset: p3ReadySnap.boss!.inkSeaTargetInset,
      },
    };
    renderer.render(summonSnap, 1 / 60, [], null);
    expect(internalRenderer.hazardGraphics.lineColors).not.toContain(0xc03024);
    expect(internalRenderer.hazardGraphics.fillColors).not.toContain(0xc03024);

    renderer.destroy();
  });

  it('dispatches edge-triggered Night 20 Ink Sea Lord synth cues (entrance, P2/P3 swell, 55% cross lock, W1/W2 whips, vortex windup, summon dedup, victory chime)', () => {
    const audio = new SynthAudio();
    const entranceSpy = vi.spyOn(audio, 'playInkSeaEntrance');
    const swellSpy = vi.spyOn(audio, 'playInkSeaTransitionSwell');
    const lockSpy = vi.spyOn(audio, 'playBossFanLock');
    const whipSpy = vi.spyOn(audio, 'playBossFanWhip');
    const vortexSpy = vi.spyOn(audio, 'playInkSeaVortexWindup');
    const summonSpy = vi.spyOn(audio, 'playBossSummonChant');
    const watchmanGongSpy = vi.spyOn(audio, 'playWatchmanGong');
    const victorySpy = vi.spyOn(audio, 'playInkSeaVictoryChime');

    const makeBossSnap = (
      overrides: Partial<NonNullable<ReturnType<CombatSim['getSnapshot']>['boss']>> = {},
    ): NonNullable<ReturnType<CombatSim['getSnapshot']>['boss']> => ({
      enemyId: 9001,
      bossId: INK_SEA_LORD_ID,
      nameZh: INK_SEA_LORD_NAME_ZH,
      hp: 900_000,
      maxHp: 900_000,
      phase: 1,
      maxPhases: 3,
      phaseTransitionTimer: 0,
      attackKind: 'none',
      attackTelegraphProgress: 0,
      aimLines: [],
      ...overrides,
    });

    // 1) Entrance fires once per enemyId
    audio.handleBossState(makeBossSnap());
    audio.handleBossState(makeBossSnap());
    expect(entranceSpy).toHaveBeenCalledTimes(1);

    // 2) Abyss tendril cross: 55% lock click + Wave 1 whip + Wave 2 whip
    audio.handleBossState(
      makeBossSnap({
        attackKind: 'abyss_tendril_cross',
        attackTelegraphProgress: 0.4,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 0, progress: 0.4 }],
      }),
    );
    expect(lockSpy).toHaveBeenCalledTimes(0);

    audio.handleBossState(
      makeBossSnap({
        attackKind: 'abyss_tendril_cross',
        attackTelegraphProgress: 0.58,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 0, progress: 0.58 }],
      }),
    );
    audio.handleBossState(
      makeBossSnap({
        attackKind: 'abyss_tendril_cross',
        attackTelegraphProgress: 0.85,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 0, progress: 0.85 }],
      }),
    );
    expect(lockSpy).toHaveBeenCalledTimes(1);

    // Wave 1 fires while P2 Wave 2 aimLines remain queued
    audio.handleBossState(
      makeBossSnap({
        phase: 2,
        attackKind: 'none',
        aimLines: [{ x1: 0, y1: 10, x2: 100, y2: 10, progress: 0.1 }],
      }),
    );
    expect(whipSpy).toHaveBeenCalledTimes(1);
    expect(whipSpy).toHaveBeenLastCalledWith(false);

    // Wave 2 fires when queued aimLines clear
    audio.handleBossState(
      makeBossSnap({
        phase: 2,
        attackKind: 'none',
        aimLines: [],
      }),
    );
    expect(whipSpy).toHaveBeenCalledTimes(2);
    expect(whipSpy).toHaveBeenLastCalledWith(true);

    // 3) Phase 2 & Phase 3 transition swells fire once per phase
    audio.handleBossState(
      makeBossSnap({
        phase: 2,
        phaseTransitionTimer: 1.2,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.11,
      }),
    );
    audio.handleBossState(
      makeBossSnap({
        phase: 2,
        phaseTransitionTimer: 0.8,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.4,
      }),
    );
    expect(swellSpy).toHaveBeenCalledTimes(1);
    expect(swellSpy).toHaveBeenLastCalledWith(2);

    audio.handleBossState(
      makeBossSnap({
        phase: 3,
        phaseTransitionTimer: 1.25,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.08,
      }),
    );
    expect(swellSpy).toHaveBeenCalledTimes(2);
    expect(swellSpy).toHaveBeenLastCalledWith(3);

    // 4) Ink Vortex windup fires on rising edge with isPhase3 flag
    audio.handleBossState(
      makeBossSnap({ phase: 3, attackKind: 'ink_vortex_barrage', attackTelegraphProgress: 0.1 }),
    );
    audio.handleBossState(
      makeBossSnap({ phase: 3, attackKind: 'ink_vortex_barrage', attackTelegraphProgress: 0.5 }),
    );
    expect(vortexSpy).toHaveBeenCalledTimes(1);
    expect(vortexSpy).toHaveBeenLastCalledWith(true);

    // 5) Summon completion plays chant and dedups 155px Boss gong_pulse without swallowing 240px Watchman gong
    audio.handleBossState(
      makeBossSnap({ phase: 3, attackKind: 'summon_minions', attackTelegraphProgress: 0.8 }),
    );
    audio.handleBossState(makeBossSnap({ phase: 3, attackKind: 'none' }));
    expect(summonSpy).toHaveBeenCalledTimes(1);
    audio.handleShockwaves([
      { id: 910, kind: 'gong_pulse', x: 700, y: 500, radius: 155, timer: 0.45, duration: 0.45 },
      { id: 911, kind: 'gong_pulse', x: 500, y: 500, radius: 240, timer: 0.45, duration: 0.45 },
    ]);
    expect(watchmanGongSpy).toHaveBeenCalledTimes(1);

    // 6) Killing Ink Sea Lord dispatches dawn victory chime
    audio.handleEvents([
      {
        type: 'enemy_killed',
        tick: 1200,
        enemyId: 9001,
        kind: INK_SEA_LORD_ID,
        x: 800,
        y: 560,
        elite: true,
      },
    ]);
    expect(victorySpy).toHaveBeenCalledTimes(1);

    // 7) resetTransient allows a fresh run to trigger entrance again
    audio.resetTransient();
    audio.handleBossState(makeBossSnap());
    expect(entranceSpy).toHaveBeenCalledTimes(2);

    // 8) Phase 3 swell synthesizes richer voices than Phase 2 on mock AudioContext
    let oscCount = 0;
    let fakeTime = 2.0;
    const makeParam = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
    });
    const fakeCtx = {
      get currentTime() {
        return fakeTime;
      },
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: vi.fn(() => Promise.resolve()),
      close: vi.fn(() => Promise.resolve()),
      createOscillator: vi.fn(() => {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(),
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }),
      createGain: vi.fn(() => ({ gain: makeParam(), connect: vi.fn() })),
      createBiquadFilter: vi.fn(() => ({
        type: 'lowpass',
        frequency: makeParam(),
        Q: makeParam(),
        connect: vi.fn(),
      })),
      createBuffer: vi.fn(() => ({ getChannelData: () => new Float32Array(44100) })),
      createBufferSource: vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      })),
    };
    const origAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = vi.fn(function MockAudioContext() {
      return fakeCtx;
    });
    try {
      const synth = new SynthAudio();
      synth.unlock();

      oscCount = 0;
      synth.playInkSeaEntrance();
      expect(oscCount).toBeGreaterThanOrEqual(4);

      fakeTime = 4.0;
      oscCount = 0;
      synth.playInkSeaTransitionSwell(2);
      const p2SwellOscs = oscCount;
      expect(p2SwellOscs).toBeGreaterThanOrEqual(3);

      fakeTime = 6.0;
      oscCount = 0;
      synth.playInkSeaTransitionSwell(3);
      expect(oscCount).toBeGreaterThan(p2SwellOscs);

      fakeTime = 8.0;
      oscCount = 0;
      synth.playInkSeaVortexWindup(true);
      expect(oscCount).toBeGreaterThanOrEqual(2);

      fakeTime = 10.0;
      oscCount = 0;
      synth.playInkSeaVictoryChime();
      expect(oscCount).toBeGreaterThanOrEqual(6);

      synth.destroy();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = origAudioCtx;
    }
  });

  it('sweeps hostile enemy bullets on Phase 2 & 3 transitions, clamps phase push inside active safe sea bounds, and gently rescues edge-caught players with zero erosion', () => {
    expect(INK_SEA_LORD_TRANSITION_RESCUE_SPEED).toBe(110);

    const sim = new CombatSim({
      seed: 'boss-n20-transition-fairness',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player as { x: number; y: number; radius: number };
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 260, p.y);

    // Advance inkSeaInset to full Phase 1 (90px)
    stepAndCollect(sim, 85);
    expect(sim.getSnapshot().boss!.inkSeaInset).toBeCloseTo(INK_SEA_LORD_INSET_P1, 3);

    // Spawn 2 hostile enemy bullets + 1 friendly player projectile
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x + 120,
      y: p.y,
      vx: -10,
      vy: 0,
      radius: 8,
      damage: 25,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x - 120,
      y: p.y,
      vx: 10,
      vy: 0,
      radius: 8,
      damage: 25,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'talisman_dart',
      x: p.x - 240,
      y: p.y - 120,
      vx: 0,
      vy: -10,
      radius: 6,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    // Position player right inside left Phase 1 safe edge, with Boss immediately to player's right pushing LEFT!
    const p1SafeMinX = DEFAULT_ARENA_CONFIG.wallInset + INK_SEA_LORD_INSET_P1 + p.radius;
    p.x = p1SafeMinX + 4;
    p.y = 600;
    boss.x = p.x + 120;
    boss.y = 600;

    // Trigger Phase 2 transition
    hitBossWithBolt(sim, boss.x, boss.y, 350_000);
    const snapAfterP2 = sim.getSnapshot();
    expect(snapAfterP2.boss!.phase).toBe(2);
    expect(snapAfterP2.boss!.phaseTransitionTimer).toBeGreaterThan(0);
    // 1) Hostile enemy bullets swept immediately, player bullet preserved!
    expect(snapAfterP2.projectiles.filter((pr) => pr.owner === 'enemy')).toHaveLength(0);
    expect(snapAfterP2.projectiles.filter((pr) => pr.owner === 'player')).toHaveLength(1);

    // 2) Step through transition: push MUST NEVER shove player below current safeMinX, and as sea grows 90->185px rescue pull nudges player smoothly inward with 0 damage!
    let prevX = p.x;
    let maxSingleTickStep = 0;
    const transEvs: SimEvent[] = [];
    for (let t = 0; t < 45; t++) {
      // Keep boss pressing from the right
      boss.x = p.x + 110;
      boss.y = p.y;
      sim.step(IDLE);
      transEvs.push(...sim.events.drain());
      const curInset = sim.getSnapshot().boss!.inkSeaInset!;
      const curSafeMinX = DEFAULT_ARENA_CONFIG.wallInset + curInset + p.radius;
      // Push never drove player deeper than initial safe edge
      expect(p.x).toBeGreaterThanOrEqual(p1SafeMinX - 0.01);
      // No instant teleport jump!
      maxSingleTickStep = Math.max(maxSingleTickStep, Math.abs(p.x - prevX));
      prevX = p.x;
      // Rescue pulls player smoothly toward safe edge once advancing sea reaches p.x
      if (t > 20) {
        expect(p.x).toBeGreaterThan(p1SafeMinX + 8);
      }
      void curSafeMinX;
    }
    expect(maxSingleTickStep).toBeLessThan(12);
    expect(transEvs.filter((e) => e.type === 'player_damaged')).toHaveLength(0);

    // Finish Phase 2 transition
    stepAndCollect(sim, 60);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    // 3) Phase 3 transition also sweeps hostile enemy bullets AND rescues player caught far outside in the ink sea
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x + 90,
      y: p.y,
      vx: -5,
      vy: 0,
      radius: 8,
      damage: 25,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    p.x = 70; // Far outside Phase 2/3 safe edge
    p.y = 600;
    boss.x = 900;
    boss.y = 600;
    hitBossWithBolt(sim, boss.x, boss.y, 350_000);
    expect(sim.getSnapshot().boss!.phase).toBe(3);
    expect(
      sim.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy'),
    ).toHaveLength(0);
    const startRescueX = p.x;
    const p3RescueEvs = stepAndCollect(sim, 60); // 1.0s of 110 px/s rescue -> ~110px inward
    expect(p3RescueEvs.filter((e) => e.type === 'player_damaged')).toHaveLength(0);
    expect(p.x - startRescueX).toBeGreaterThan(95);
    expect(p.x - startRescueX).toBeLessThan(125);
  });

  it('opens 1.00s 「潮汐竭力 · 易伤+20%」 after cross (P1 W1 / P2-P3 W2) & final vortex wave with 1.20x amp, 35% cap & phase-lock safety, freeze pause, hash sensitivity, renderer & audio cues', () => {
    expect(INK_SEA_LORD_EXPOSE_DURATION_SEC).toBe(1.0);
    expect(INK_SEA_LORD_EXPOSE_DAMAGE_MULT).toBe(1.2);

    const sim = new CombatSim({
      seed: 'boss-n20-expose-window',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0, damagePct: 1.0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 250, p.y);

    // 1) Phase 1 abyss_tendril_cross opens exact 0.75s exposeTimer right after Wave 1
    boss.bossPatternIdx = 0; // abyss_tendril_cross
    boss.aiTimer = 0.02;
    let sawP1Expose = false;
    for (let t = 0; t < 120; t++) {
      const prevAtk = sim.getSnapshot().boss?.attackKind ?? 'none';
      sim.step(IDLE);
      sim.events.drain();
      const b = sim.getSnapshot().boss!;
      if (prevAtk === 'abyss_tendril_cross' && b.attackKind === 'none') {
        expect(b.exposeTimer).toBeCloseTo(INK_SEA_LORD_EXPOSE_DURATION_SEC, 4);
        expect(b.exposeDuration).toBe(INK_SEA_LORD_EXPOSE_DURATION_SEC);
        sawP1Expose = true;
        break;
      }
    }
    expect(sawP1Expose).toBe(true);

    // 2) Rooted stationary while exposed + freeze pauses exposeTimer + getStateHash() sensitivity
    const bxBefore = boss.x;
    const byBefore = boss.y;
    const expBefore = sim.getSnapshot().boss!.exposeTimer!;
    boss.frozenTimer = 0.25;
    stepAndCollect(sim, 6);
    expect(sim.getSnapshot().boss!.exposeTimer).toBeCloseTo(expBefore, 5);
    expect(boss.x).toBeCloseTo(bxBefore, 4);
    expect(boss.y).toBeCloseTo(byBefore, 4);
    boss.frozenTimer = 0;

    // Hash sensitivity on bossRuntime.exposeTimer
    const hBase = sim.getStateHash();
    const internal = sim as unknown as { bossRuntime: { exposeTimer: number } };
    const origExp = internal.bossRuntime.exposeTimer;
    internal.bossRuntime.exposeTimer = origExp - 0.15;
    expect(sim.getStateHash()).not.toBe(hBase);
    internal.bossRuntime.exposeTimer = origExp;
    expect(sim.getStateHash()).toBe(hBase);

    // Renderer draws fractured golden ring + 「潮汐竭力 · 易伤+20%」 label & SynthAudio fires rising-edge chime
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const exposeSnap = sim.getSnapshot();
    renderer.render(exposeSnap, 1 / 60, [], null);
    expect(
      texts.some((t) => t.visible && t.text === '「潮汐竭力 · 易伤+20%」'),
    ).toBe(true);
    renderer.destroy();

    const audio = new SynthAudio();
    const chimeSpy = vi.spyOn(audio, 'playBossExposeChime');
    audio.handleBossState(exposeSnap.boss);
    audio.handleBossState(exposeSnap.boss);
    expect(chimeSpy).toHaveBeenCalledTimes(1);

    // 3) 1.20x damage amplification during expose (100,000 -> 120,000), still strictly respecting 35% cap & 400k Phase 2 lock!
    const hpBeforeAmp = boss.hp;
    hitBossWithBolt(sim, boss.x, boss.y, 100_000);
    expect(hpBeforeAmp - boss.hp).toBe(120_000);

    // Huge hit while exposed MUST still stop at exact 400,000 Phase 2 floor AND clear exposeTimer to 0 immediately!
    hitBossWithBolt(sim, boss.x, boss.y, 350_000);
    expect(boss.hp).toBe(400_000);
    expect(sim.getSnapshot().boss!.phase).toBe(2);
    expect(sim.getSnapshot().boss!.exposeTimer).toBe(0);

    // Finish Phase 2 transition
    stepAndCollect(sim, Math.ceil(INK_SEA_LORD_PHASE_TRANSITION_SEC * 60) + 2);

    // 4) Phase 2 abyss_tendril_cross MUST NOT expose after Wave 1, MUST expose 0.75s right after Wave 2!
    boss.bossPatternIdx = 0; // abyss_tendril_cross
    boss.aiTimer = 0.02;
    let sawP2CrossW1NoExpose = false;
    let sawP2CrossW2Expose = false;
    for (let t = 0; t < 150; t++) {
      const prev = sim.getSnapshot();
      const prevAtk = prev.boss?.attackKind ?? 'none';
      const prevAim = prev.boss?.aimLines.length ?? 0;
      sim.step(IDLE);
      sim.events.drain();
      const cur = sim.getSnapshot();
      if (prevAtk === 'abyss_tendril_cross' && cur.boss!.attackKind === 'none') {
        expect(cur.boss!.exposeTimer).toBe(0);
        sawP2CrossW1NoExpose = true;
      } else if (sawP2CrossW1NoExpose && prevAim > 0 && cur.boss!.aimLines.length === 0) {
        expect(cur.boss!.exposeTimer).toBeCloseTo(INK_SEA_LORD_EXPOSE_DURATION_SEC, 4);
        sawP2CrossW2Expose = true;
        break;
      }
    }
    expect(sawP2CrossW1NoExpose).toBe(true);
    expect(sawP2CrossW2Expose).toBe(true);

    // 5) Phase 3 ink_vortex_barrage MUST NOT expose after Waves 1 & 2, MUST expose 0.75s right after Wave 3!
    pushBossToPhaseAndFinishTransition(sim, 3);
    boss.bossPatternIdx = 1; // ink_vortex_barrage in INK_SEA_P3_PATTERNS
    boss.aiTimer = 0.02;
    let vortexWavesSeen = 0;
    let sawP3VortexFinalExpose = false;
    for (let t = 0; t < 200; t++) {
      const prev = sim.getSnapshot();
      const prevB = prev.projectiles.filter((pr) => pr.owner === 'enemy').length;
      sim.step(IDLE);
      sim.events.drain();
      const cur = sim.getSnapshot();
      const curB = cur.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (curB - prevB >= 10) {
        vortexWavesSeen += 1;
        if (vortexWavesSeen < 3) {
          expect(cur.boss!.exposeTimer).toBe(0);
        } else {
          expect(cur.boss!.exposeTimer).toBeCloseTo(INK_SEA_LORD_EXPOSE_DURATION_SEC, 4);
          sawP3VortexFinalExpose = true;
          break;
        }
      }
    }
    expect(vortexWavesSeen).toBe(3);
    expect(sawP3VortexFinalExpose).toBe(true);

    // 6) Exposed single-hit cap strictly capped at 35% (210,000) even after 1.20x amplification!
    boss.hp = 500_000;
    hitBossWithBolt(sim, boss.x, boss.y, 300_000); // 300k * 1.2 = 360k -> capped to 210k!
    expect(500_000 - boss.hp).toBe(210_000);
  });

  it('tightens ink_tide_surge rim to z.radius + p.radius * 0.45 and enforces >= 72px anti-point-blank mirror on summon_minions inside safe ink-sea bounds', () => {
    // 1) Tightened ink_tide_surge rim A/B: just outside visual circle (r + 0.7*pR) is safe; inside (r + 0.3*pR) hits
    const testSurgeRim = (distFromCenter: number) => {
      const sim = new CombatSim({
        seed: 'boss-n20-surge-rim',
        night: INK_SEA_LORD_NIGHT,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
      });
      sim.events.drain();
      const p = sim.getSnapshot().player as { x: number; y: number; radius: number };
      const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 280, p.y);
      boss.bossPatternIdx = 1; // ink_tide_surge
      boss.aiTimer = 0.02;

      // Wait for surge zones to spawn
      let zone0: { x: number; y: number; radius: number } | null = null;
      for (let t = 0; t < 20; t++) {
        sim.step(IDLE);
        sim.events.drain();
        const z = sim.getSnapshot().boss?.zones?.[0];
        if (z) {
          zone0 = { x: z.x, y: z.y, radius: z.radius };
          break;
        }
      }
      expect(zone0).not.toBeNull();
      // Place player cleanly at exact offset from zone0 (and away from flanking zones 1 & 2)
      const zones = sim.getSnapshot().boss!.zones!;
      let chosenX = zone0!.x + distFromCenter;
      let chosenY = zone0!.y;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const cx = zone0!.x + Math.cos(a) * distFromCenter;
        const cy = zone0!.y + Math.sin(a) * distFromCenter;
        if (
          zones.slice(1).every((oz) => Math.hypot(cx - oz.x, cy - oz.y) > oz.radius + 40)
        ) {
          chosenX = cx;
          chosenY = cy;
          break;
        }
      }

      let dmgCount = 0;
      for (let t = 0; t < 120; t++) {
        p.x = chosenX;
        p.y = chosenY;
        const preAtk = sim.getSnapshot().boss?.attackKind ?? 'none';
        sim.step(IDLE);
        const evs = sim.events.drain();
        if (preAtk === 'ink_tide_surge' && sim.getSnapshot().boss?.attackKind === 'none') {
          dmgCount = evs.filter((e) => e.type === 'player_damaged').length;
          break;
        }
      }
      return dmgCount;
    };

    const playerR = new CombatSim({ seed: 'pr', night: 20 }).getSnapshot().player.radius;
    expect(testSurgeRim(INK_SEA_LORD_TIDE_ZONE_RADIUS + playerR * 0.7)).toBe(0);
    expect(testSurgeRim(INK_SEA_LORD_TIDE_ZONE_RADIUS + playerR * 0.3)).toBe(1);

    // 2) Anti-point-blank >= 72px safe mirror on Phase 3 summon_minions
    const simM = new CombatSim({
      seed: 'boss-n20-summon-mirror',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    simM.events.drain();
    const pm = simM.getSnapshot().player as { x: number; y: number };
    const bossM = simM.spawnBoss(INK_SEA_LORD_ID, 800, 600);
    pushBossToPhaseAndFinishTransition(simM, 3);
    // Clear existing escorts
    for (const en of simM.getSnapshot().enemies) {
      if (!en.isBoss) en.hp = 0;
    }
    stepAndCollect(simM, 2);

    // Place player right on the raw summon offset arc (angleToPlayer + PI/2, dist = boss.radius + 48 = 120)
    bossM.x = 800;
    bossM.y = 600;
    pm.x = 800;
    pm.y = 480;
    bossM.bossPatternIdx = 3; // summon_minions in INK_SEA_P3_PATTERNS
    bossM.aiTimer = 0.02;

    const safeMinX = DEFAULT_ARENA_CONFIG.wallInset + INK_SEA_LORD_INSET_P3 + 24;
    const safeMaxX = DEFAULT_ARENA_CONFIG.width - DEFAULT_ARENA_CONFIG.wallInset - INK_SEA_LORD_INSET_P3 - 24;
    const safeMinY = DEFAULT_ARENA_CONFIG.wallInset + INK_SEA_LORD_INSET_P3 + 24;
    const safeMaxY = DEFAULT_ARENA_CONFIG.height - DEFAULT_ARENA_CONFIG.wallInset - INK_SEA_LORD_INSET_P3 - 24;

    let summoned = false;
    for (let t = 0; t < 100; t++) {
      // Pin player onto one of the exact raw landing spots right before completion
      const aToP = Math.atan2(pm.y - bossM.y, pm.x - bossM.x);
      const rawA = aToP + Math.PI * 0.5;
      const preAtk = simM.getSnapshot().boss?.attackKind ?? 'none';
      if (preAtk === 'summon_minions' && simM.getSnapshot().boss!.attackTelegraphProgress > 0.8) {
        pm.x = bossM.x + Math.cos(rawA) * (bossM.radius + 48);
        pm.y = bossM.y + Math.sin(rawA) * (bossM.radius + 48);
      }
      simM.step(IDLE);
      simM.events.drain();
      if (preAtk === 'summon_minions' && simM.getSnapshot().boss?.attackKind === 'none') {
        const escorts = simM.getSnapshot().enemies.filter((e) => !e.isBoss && e.hp > 0);
        expect(escorts.length).toBeGreaterThanOrEqual(3);
        for (const es of escorts) {
          expect(Math.hypot(es.x - pm.x, es.y - pm.y)).toBeGreaterThanOrEqual(71.5);
          expect(es.x).toBeGreaterThanOrEqual(safeMinX - 1);
          expect(es.x).toBeLessThanOrEqual(safeMaxX + 1);
          expect(es.y).toBeGreaterThanOrEqual(safeMinY - 1);
          expect(es.y).toBeLessThanOrEqual(safeMaxY + 1);
        }
        summoned = true;
        break;
      }
    }
    expect(summoned).toBe(true);
  });

  it('delivers Night 20 Ink Sea Lord impact feel: expose-punish hitstop/recoil, P2/P3 Beat-2 sea-surge shake, debounced ink_tide_surge shake (respecting shakeScale=0) & 0.135s final victory climax', () => {
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internal = renderer as unknown as {
      hitstopTimer: number;
      trauma: number;
      bossHitRecoilTimer: number;
      bossHitIsExpose: boolean;
      bossHitIsHeavy: boolean;
      bossImpactRingTimer: number;
      bossImpactRingIsExpose: boolean;
      bossHudShakeTimer: number;
      bossHudFlashIsExpose: boolean;
      bossPhaseSealRingTimer: number;
      bossPhaseSealRingMaxRadius: number;
      inkSeaTransitionSurgePhase: number;
      renderTime: number;
    };

    const sim = new CombatSim({
      seed: 'boss-n20-impact-feel',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const bossEntity = sim.spawnBoss(INK_SEA_LORD_ID);
    const baseSnap = sim.getSnapshot();
    const baseBoss = baseSnap.boss!;
    renderer.render(baseSnap, 1 / 60, [], null);

    // 1) Expose-window cap-slam during 潮汐竭力 triggers heavy 0.072s hitstop, golden ring, recoil, HUD shake & 破绽重创
    const exposedBoss = { ...baseBoss, exposeTimer: 0.85, phaseTransitionTimer: 0 };
    renderer.onSimEvents(
      [
        {
          type: 'damage_dealt',
          tick: 12,
          enemyId: bossEntity.id,
          x: bossEntity.x,
          y: bossEntity.y,
          amount: Math.round(baseBoss.maxHp * 0.28),
          crit: true,
          isSpell: true,
          element: 'ember',
        },
      ],
      exposedBoss,
    );
    expect(internal.hitstopTimer).toBeCloseTo(0.072, 3);
    expect(internal.bossHitRecoilTimer).toBeGreaterThan(0.15);
    expect(internal.bossHitIsExpose).toBe(true);
    expect(internal.bossHitIsHeavy).toBe(true);
    expect(internal.bossImpactRingTimer).toBeGreaterThan(0.25);
    expect(internal.bossImpactRingIsExpose).toBe(true);
    expect(internal.bossHudShakeTimer).toBeGreaterThan(0.15);
    expect(internal.bossHudFlashIsExpose).toBe(true);
    expect(texts.some((t) => t.text === '破绽重创')).toBe(true);

    // 2) Phase 2 Beat-2 sea-surge edge-triggers once at p >= 0.55 (220px wave + 0.52 trauma) and does NOT double-fire
    internal.trauma = 0;
    internal.bossPhaseSealRingTimer = 0;
    const p2Pre = {
      ...baseSnap,
      boss: {
        ...baseBoss,
        phase: 2,
        phaseTransitionTimer: 0.72,
        attackTelegraphProgress: 0.48,
        inkSeaInset: 95,
      },
    };
    renderer.render(p2Pre, 1 / 60, [], null);
    expect(internal.inkSeaTransitionSurgePhase).toBe(0);
    expect(internal.bossPhaseSealRingTimer).toBe(0);

    const p2Beat2 = {
      ...baseSnap,
      boss: {
        ...baseBoss,
        phase: 2,
        phaseTransitionTimer: 0.56,
        attackTelegraphProgress: 0.58,
        inkSeaInset: 135,
      },
    };
    renderer.render(p2Beat2, 1 / 60, [], null);
    expect(internal.inkSeaTransitionSurgePhase).toBe(2);
    expect(internal.trauma).toBeGreaterThan(0.45);
    expect(internal.trauma).toBeLessThanOrEqual(0.52);
    expect(internal.bossPhaseSealRingMaxRadius).toBe(220);

    internal.trauma = 0;
    const p2Later = {
      ...baseSnap,
      boss: {
        ...baseBoss,
        phase: 2,
        phaseTransitionTimer: 0.3,
        attackTelegraphProgress: 0.78,
        inkSeaInset: 165,
      },
    };
    renderer.render(p2Later, 1 / 60, [], null);
    expect(internal.trauma).toBe(0);

    // 3) Reset on !inTransition, then Phase 3 Beat-2 triggers stronger 0.64 trauma & 255px vermilion wave
    renderer.render(
      { ...baseSnap, boss: { ...baseBoss, phase: 2, phaseTransitionTimer: 0 } },
      1 / 60,
      [],
      null,
    );
    expect(internal.inkSeaTransitionSurgePhase).toBe(0);

    internal.trauma = 0;
    const p3Beat2 = {
      ...baseSnap,
      boss: {
        ...baseBoss,
        phase: 3,
        phaseTransitionTimer: 0.52,
        attackTelegraphProgress: 0.6,
        inkSeaInset: 195,
      },
    };
    renderer.render(p3Beat2, 1 / 60, [], null);
    expect(internal.inkSeaTransitionSurgePhase).toBe(3);
    expect(internal.trauma).toBeGreaterThan(0.56);
    expect(internal.trauma).toBeLessThanOrEqual(0.64);
    expect(internal.bossPhaseSealRingMaxRadius).toBe(255);

    // 4) 5 simultaneous ink_tide_surge zones trigger ONE debounced +0.38 trauma pulse, and shakeScale=0 yields 0
    renderer.render(
      { ...baseSnap, boss: { ...baseBoss, phase: 3, phaseTransitionTimer: 0 } },
      1 / 60,
      [],
      null,
    );
    internal.trauma = 0;
    const fiveSurges = Array.from({ length: 5 }, (_, idx) => ({
      id: 9001 + idx,
      kind: 'ink_tide_surge' as const,
      x: 560 + idx * 110,
      y: 520,
      radius: 112,
      timer: 0.44,
      duration: 0.44,
    }));
    renderer.render({ ...baseSnap, shockwaves: fiveSurges }, 1 / 60, [], null);
    expect(internal.trauma).toBeGreaterThan(0.3);
    expect(internal.trauma).toBeLessThanOrEqual(0.4);

    // Zero screen-shake accessibility guard
    renderer.setShakeScale(0);
    internal.renderTime += 0.35;
    renderer.render(
      {
        ...baseSnap,
        shockwaves: [
          {
            id: 9101,
            kind: 'ink_tide_surge',
            x: 780,
            y: 520,
            radius: 112,
            timer: 0.44,
            duration: 0.44,
          },
        ],
      },
      1 / 60,
      [],
      null,
    );
    expect(internal.trauma).toBe(0);

    // 5) Final Boss kill climax delivers longest 0.135s hitstop & 270px dawn seal-shatter wave
    renderer.setShakeScale(1);
    internal.trauma = 0;
    renderer.onSimEvents(
      [
        {
          type: 'enemy_killed',
          tick: 999,
          enemyId: bossEntity.id,
          kind: INK_SEA_LORD_ID,
          x: bossEntity.x,
          y: bossEntity.y,
          elite: true,
        },
      ],
      baseBoss,
    );
    expect(internal.hitstopTimer).toBeCloseTo(0.135, 3);
    expect(internal.bossPhaseSealRingMaxRadius).toBe(270);
    expect(internal.trauma).toBeGreaterThanOrEqual(0.85);

    renderer.destroy();
  });

  it('dispatches Night 20 Beat-2 playInkSeaPhaseSurge(2|3) once per transition and synthesizes denser Phase 3 + shatter-to-dawn victory audio', () => {
    const audio = new SynthAudio();
    const swellSpy = vi.spyOn(audio, 'playInkSeaTransitionSwell');
    const surgeSpy = vi.spyOn(audio, 'playInkSeaPhaseSurge');

    const baseBoss: import('../src/sim/combat/types').BossStateSnapshot = {
      enemyId: 404,
      bossId: INK_SEA_LORD_ID,
      nameZh: '墨海之主',
      hp: 85_000,
      maxHp: 135_000,
      phase: 2,
      maxPhases: 3,
      phaseTransitionTimer: 1.1,
      attackKind: 'none',
      attackTelegraphProgress: 0.2,
      aimLines: [],
    };

    // Beat 1 at p=0.2 -> swell only, no Beat-2 surge yet
    audio.handleBossState(baseBoss, 'combat');
    expect(swellSpy).toHaveBeenCalledTimes(1);
    expect(swellSpy).toHaveBeenLastCalledWith(2);
    expect(surgeSpy).toHaveBeenCalledTimes(0);

    // Beat 2 at p=0.58 -> fires playInkSeaPhaseSurge(2) once
    audio.handleBossState({ ...baseBoss, phaseTransitionTimer: 0.55, attackTelegraphProgress: 0.58 }, 'combat');
    audio.handleBossState({ ...baseBoss, phaseTransitionTimer: 0.35, attackTelegraphProgress: 0.74 }, 'combat');
    expect(surgeSpy).toHaveBeenCalledTimes(1);
    expect(surgeSpy).toHaveBeenLastCalledWith(2);

    // Phase 3 transition Beat 1 -> Beat 2 at p=0.56 -> fires playInkSeaPhaseSurge(3) once
    const p3Base = { ...baseBoss, phase: 3, phaseTransitionTimer: 1.25, attackTelegraphProgress: 0.15 };
    audio.handleBossState(p3Base, 'combat');
    expect(swellSpy).toHaveBeenCalledTimes(2);
    expect(swellSpy).toHaveBeenLastCalledWith(3);
    expect(surgeSpy).toHaveBeenCalledTimes(1);

    audio.handleBossState({ ...p3Base, phaseTransitionTimer: 0.52, attackTelegraphProgress: 0.57 }, 'combat');
    audio.handleBossState({ ...p3Base, phaseTransitionTimer: 0.25, attackTelegraphProgress: 0.8 }, 'combat');
    expect(surgeSpy).toHaveBeenCalledTimes(2);
    expect(surgeSpy).toHaveBeenLastCalledWith(3);

    // Mock AudioContext oscillator & noise synthesis verification for Phase 2 vs Phase 3 & shatter-to-dawn victory
    let oscCount = 0;
    let noiseCount = 0;
    let fakeTime = 1.0;
    const makeParam = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
    });
    const fakeCtx = {
      get currentTime() {
        return fakeTime;
      },
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: vi.fn(() => Promise.resolve()),
      close: vi.fn(() => Promise.resolve()),
      createOscillator: vi.fn(() => {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(),
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }),
      createGain: vi.fn(() => ({ gain: makeParam(), connect: vi.fn() })),
      createBiquadFilter: vi.fn(() => ({
        type: 'bandpass',
        frequency: makeParam(),
        Q: makeParam(),
        connect: vi.fn(),
      })),
      createBuffer: vi.fn(() => ({ getChannelData: () => new Float32Array(44100) })),
      createBufferSource: vi.fn(() => {
        noiseCount += 1;
        return { buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      }),
    };
    const origAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = vi.fn(function MockAudioContext() {
      return fakeCtx;
    });
    try {
      const synth = new SynthAudio();
      synth.unlock();

      oscCount = 0;
      noiseCount = 0;
      synth.playInkSeaPhaseSurge(2);
      const p2Oscs = oscCount;
      expect(p2Oscs).toBeGreaterThanOrEqual(4);
      expect(noiseCount).toBe(1);

      fakeTime = 2.5;
      oscCount = 0;
      noiseCount = 0;
      synth.playInkSeaPhaseSurge(3);
      expect(oscCount).toBeGreaterThan(p2Oscs);
      expect(noiseCount).toBe(1);

      fakeTime = 4.5;
      oscCount = 0;
      noiseCount = 0;
      synth.playInkSeaVictoryChime();
      expect(oscCount).toBeGreaterThanOrEqual(7); // shatter sub + bronze bell + 5-note dawn arpeggio
      expect(noiseCount).toBe(1); // clearing shatter burst
      synth.destroy();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = origAudioCtx;
    }

    audio.destroy();
  });
});
