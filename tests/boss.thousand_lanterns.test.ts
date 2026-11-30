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
  PAPER_JUDGE_ID,
  PAPER_JUDGE_NIGHT,
  THOUSAND_LANTERNS_CINDER_ZONE_RADIUS,
  THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT,
  THOUSAND_LANTERNS_EXPOSE_DURATION_SEC,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_KILL_INK_DROPS,
  THOUSAND_LANTERNS_MAX_ESCORT_MINIONS,
  THOUSAND_LANTERNS_MAX_HP,
  THOUSAND_LANTERNS_NAME_ZH,
  THOUSAND_LANTERNS_NIGHT,
  THOUSAND_LANTERNS_PHASE2_HP_FRAC,
  THOUSAND_LANTERNS_PHASE_TRANSITION_SEC,
  THOUSAND_LANTERNS_RADIUS,
  THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
  THOUSAND_LANTERNS_SPAWN_TICK,
  THOUSAND_LANTERNS_VICTORY_BUFFER_SEC,
  type BossStateSnapshot,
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
    playedCardIds: ['l1', 'l2'],
    scoringCardIds: ['l1', 'l2'],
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
    makeCard('l1', 'ember', 10),
    makeCard('l2', 'frost', 10),
    makeCard('l3', 'thunder', 9),
    makeCard('l4', 'shadow', 9),
    makeCard('l5', 'ember', 8),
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

function pushBossToPhase2AndFinishTransition(
  sim: CombatSim,
  bossX: number,
  bossY: number,
): void {
  // Two 35%-capped hits (28,000 + locked 12,000) cleanly cross 80,000 -> 40,000
  for (let h = 0; h < 2; h++) {
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: bossX,
      y: bossY,
      vx: 0,
      vy: 0,
      radius: 16,
      damage: 60_000,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE);
    sim.events.drain();
  }
  expect(sim.getSnapshot().boss?.phase).toBe(2);
  const transitionTicks = Math.ceil(THOUSAND_LANTERNS_PHASE_TRANSITION_SEC * 60) + 2;
  stepAndCollect(sim, transitionTicks);
  expect(sim.getSnapshot().boss?.phaseTransitionTimer).toBe(0);
}

function createStubScene(width = 1280, height = 720) {
  const texts: Array<{ text: string; visible: boolean }> = [];
  const graphicsList: Array<{
    clearCount: number;
    drawOps: number;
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
      visible: true,
      lineColors: [] as number[],
      fillColors: [] as number[],
      clear() { g.clearCount += 1; g.lineColors.length = 0; g.fillColors.length = 0; return g; },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      fillStyle(color?: number) { if (typeof color === 'number') g.fillColors.push(color); return g; },
      fillRect() { g.drawOps += 1; return g; },
      fillRoundedRect() { g.drawOps += 1; return g; },
      fillCircle() { g.drawOps += 1; return g; },
      fillEllipse() { g.drawOps += 1; return g; },
      fillTriangle() { g.drawOps += 1; return g; },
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

describe('M2b Night 14 Multi-Phase Arena-Hazard Boss — Thousand Lantern Pavilion (千灯阁)', () => {
  it('auto-spawns Thousand Lantern Pavilion on Night 14 tick 30 with 80,000 HP, 4 symmetric pillars, gentle escort cap, and skips placeholder vanguards', () => {
    expect(THOUSAND_LANTERNS_ID).toBe('thousand_lantern_pavilion');
    expect(THOUSAND_LANTERNS_NAME_ZH).toBe('千灯阁');
    expect(THOUSAND_LANTERNS_NIGHT).toBe(14);
    expect(THOUSAND_LANTERNS_MAX_HP).toBe(80_000);
    expect(THOUSAND_LANTERNS_RADIUS).toBe(64);
    expect(THOUSAND_LANTERNS_SPAWN_TICK).toBe(30);
    expect(THOUSAND_LANTERNS_KILL_INK_DROPS).toBe(120);
    expect(THOUSAND_LANTERNS_VICTORY_BUFFER_SEC).toBe(1.5);

    const spec14 = getNightWaveSpec(THOUSAND_LANTERNS_NIGHT);
    expect(spec14.isBossNight).toBe(true);
    expect(spec14.bossId).toBe(THOUSAND_LANTERNS_ID);
    expect(spec14.maxActiveEnemies).toBe(34);
    // Other nights remain strictly untouched
    expect(getNightWaveSpec(7).bossId).toBe(PAPER_JUDGE_ID);
    expect(getNightWaveSpec(13).bossId).toBeUndefined();
    expect(getNightWaveSpec(15).bossId).toBeUndefined();

    const sim = new CombatSim({
      seed: 'boss-n14-spawn',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const startEv = sim.events.drain().find((e) => e.type === 'night_started');
    expect(startEv).toBeDefined();
    if (startEv?.type === 'night_started') {
      expect(startEv.night).toBe(14);
      expect(startEv.durationSec).toBe(getNightDurationSec(14));
      expect(startEv.isBossNight).toBe(true);
    }

    // Ticks 1..29: Boss has not entered yet
    stepAndCollect(sim, THOUSAND_LANTERNS_SPAWN_TICK - 1);
    expect(sim.getSnapshot().boss).toBeNull();

    // Tick 30 (0.5s @ 60Hz): Thousand Lantern Pavilion spawns cleanly
    stepAndCollect(sim, 1);
    const snap30 = sim.getSnapshot();
    expect(snap30.boss).not.toBeNull();
    expect(snap30.boss!.bossId).toBe(THOUSAND_LANTERNS_ID);
    expect(snap30.boss!.nameZh).toBe(THOUSAND_LANTERNS_NAME_ZH);
    expect(snap30.boss!.hp).toBe(80_000);
    expect(snap30.boss!.maxHp).toBe(80_000);
    expect(snap30.boss!.phase).toBe(1);
    expect(snap30.boss!.maxPhases).toBe(2);
    expect(snap30.boss!.phaseTransitionTimer).toBe(0);
    expect(snap30.boss!.pillars).toBeDefined();
    expect(snap30.boss!.pillars).toHaveLength(4);
    expect(snap30.boss!.zones).toBeDefined();

    // Verify 4 pillars are placed symmetrically around courtyard center
    const cx = snap30.arena.width * 0.5;
    const cy = snap30.arena.height * 0.5;
    const pil = snap30.boss!.pillars!;
    expect(pil[0].x + pil[2].x).toBeCloseTo(cx * 2, 1);
    expect(pil[0].y + pil[2].y).toBeCloseTo(cy * 2, 1);
    expect(pil[1].x + pil[3].x).toBeCloseTo(cx * 2, 1);
    expect(pil[1].y + pil[3].y).toBeCloseTo(cy * 2, 1);

    const bossEntity = snap30.enemies.find((e) => e.id === snap30.boss!.enemyId);
    expect(bossEntity).toBeDefined();
    expect(bossEntity!.kind).toBe(THOUSAND_LANTERNS_ID);
    expect(bossEntity!.isBoss).toBe(true);
    expect(bossEntity!.elite).toBe(true);

    // Visual viewport regression guard (1280x720 centered on player at (800, 600)):
    // Pavilion must spawn in unobstructed courtyard space (below top 180px WickBar+BossHUD, above 506px HandDock)
    const screenX = 640 + (bossEntity!.x - snap30.player.x);
    const screenY = 360 + (bossEntity!.y - snap30.player.y);
    expect(screenY - bossEntity!.radius).toBeGreaterThanOrEqual(180);
    expect(screenY + bossEntity!.radius).toBeLessThanOrEqual(506);
    expect(screenX + bossEntity!.radius).toBeLessThanOrEqual(1200);
    expect(screenX - bossEntity!.radius).toBeGreaterThanOrEqual(80);
    expect(bossEntity!.radius).toBe(THOUSAND_LANTERNS_RADIUS);

    // Advance past 22% progress (~12.1s = 730 ticks, past Night 14 placeholder vanguard triggerProgress 0.18)
    // Verify Night 14 skips placeholder vanguard spawns while Thousand Lantern Pavilion owns the night
    stepAndCollect(sim, 740);
    expect(sim.getSnapshot().enemies.some((e) => e.isVanguard === true)).toBe(false);
    expect(sim.getSnapshot().boss?.bossId).toBe(THOUSAND_LANTERNS_ID);
  });

  it('enforces 35% (28,000) single-hit cap including 5-Thunder & 5-Ember same-tick guardrails, locks 50% (40,000) Phase 2 transition with 1.25s invuln & CC immunity', () => {
    const singleHitCap = Math.floor(
      THOUSAND_LANTERNS_MAX_HP * THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
    );
    const phase2Floor = Math.ceil(
      THOUSAND_LANTERNS_MAX_HP * THOUSAND_LANTERNS_PHASE2_HP_FRAC,
    );
    expect(singleHitCap).toBe(28_000);
    expect(phase2Floor).toBe(40_000);

    // --- A) 5-Thunder multi-bounce + retrigger extreme burst strictly capped at 28,000 in 1 cast ---
    const thunderMock = createMockSpellEngine(
      makeBreakdown({
        primaryElement: 'thunder',
        finalScore: 300_000,
        retriggerCount: 1,
        spellModifiers: {
          thunderBounceKeystone: true,
          chainBonus: 5,
          critChanceBonus: -10,
        },
      }),
    );
    const sim = new CombatSim({
      seed: 'boss-n14-phase-lock',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0, damagePct: 1.0 },
      cardEngine: thunderMock.engine,
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(THOUSAND_LANTERNS_ID, p.x + 140, p.y);

    // 1) Massive 5-Thunder multi-hop hit on full 80,000 HP -> strictly capped at 28,000 (52,000 HP left), stays Phase 1!
    const hit1Evs = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    const dmg1Total = hit1Evs
      .filter(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt' && e.enemyId === boss.id,
      )
      .reduce((sum, e) => sum + e.amount, 0);
    expect(dmg1Total).toBe(singleHitCap);
    expect(boss.hp).toBe(THOUSAND_LANTERNS_MAX_HP - singleHitCap);
    expect(sim.getSnapshot().boss!.phase).toBe(1);
    expect(hit1Evs.some((e) => e.type === 'boss_phase_changed')).toBe(false);

    // 2) Second huge hit crosses <= 40,000: locks HP at EXACTLY 40,000, emits boss_phase_changed(phase: 2), lights all 4 pillars!
    thunderMock.setCooldown(0);
    const hit2Evs = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    const phaseEvs = hit2Evs.filter(
      (e): e is Extract<SimEvent, { type: 'boss_phase_changed' }> =>
        e.type === 'boss_phase_changed',
    );
    expect(phaseEvs).toHaveLength(1);
    expect(phaseEvs[0].bossId).toBe(THOUSAND_LANTERNS_ID);
    expect(phaseEvs[0].phase).toBe(2);
    expect(boss.hp).toBe(phase2Floor);

    const postPhaseSnap = sim.getSnapshot();
    expect(postPhaseSnap.boss!.phase).toBe(2);
    expect(postPhaseSnap.boss!.attackKind).toBe('phase_transition');
    expect(postPhaseSnap.boss!.phaseTransitionTimer).toBeCloseTo(
      THOUSAND_LANTERNS_PHASE_TRANSITION_SEC - 1 / 60,
      2,
    );
    expect(postPhaseSnap.boss!.pillars!.every((pil) => pil.lit === true)).toBe(true);
    expect(
      postPhaseSnap.shockwaves.some((sw) => sw.kind === 'boss_phase_burst'),
    ).toBe(true);

    // 3) During 1.25s transition window: Boss is completely invulnerable AND immune to freeze/slow!
    thunderMock.setCooldown(0);
    thunderMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'frost',
        finalScore: 300_000,
      }),
    );
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 16,
      damage: 25_000,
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
      invulnEvs.filter(
        (e) => e.type === 'damage_dealt' && e.enemyId === boss.id,
      ),
    ).toHaveLength(0);
    expect(boss.hp).toBe(phase2Floor);
    expect(boss.frozenTimer).toBe(0);
    expect(boss.slowTimer).toBe(0);

    // Still transitioning at 0.9s (54 ticks — strictly longer than Paper Judge's 0.8s!)
    stepAndCollect(sim, 52);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBeGreaterThan(0);

    // Finish remaining transition ticks (75 total = 1.25s)
    stepAndCollect(sim, 25);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    // --- B) 5-Ember same-tick crowd-detonation guardrail in Phase 2 (40,000 HP + 12 exploding mobs) ---
    thunderMock.setCooldown(0);
    thunderMock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'ember',
        finalScore: 300_000,
        spellModifiers: {
          emberDetonateKeystone: true,
          critChanceBonus: -10,
          aoeRadiusMult: 1.0,
        },
      }),
    );
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const mob = sim.spawnEnemy(
        'ink_spirit',
        boss.x + Math.cos(a) * 58,
        boss.y + Math.sin(a) * 58,
        false,
      );
      mob.hp = 10;
      mob.maxHp = 600;
    }

    stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    // Total damage from main ember nuke + 12 residual death blasts in same tick strictly <= 28,000!
    expect(phase2Floor - boss.hp).toBe(singleHitCap);
    expect(boss.hp).toBe(phase2Floor - singleHitCap);
    expect(sim.getSnapshot().boss).not.toBeNull();
  });

  it('executes Phase 1 arena hazards (pillars + crossbeams + parry + cinder zones + dash i-frame evade + minion cap) and Phase 2 upgraded cycle with frozen Wave 2 pause', () => {
    // --- A) Phase 1 full 3-move cycle: lantern_crossbeams -> lantern_cinder_zones -> summon_minions ---
    const simP1 = new CombatSim({
      seed: 'boss-n14-p1-hazards',
      night: THOUSAND_LANTERNS_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    simP1.events.drain();
    const p1 = simP1.getSnapshot().player;
    const bossP1 = simP1.spawnBoss(THOUSAND_LANTERNS_ID, p1.x, p1.y - 260);

    let firstAimLineRef: unknown = null;
    let reusedAimLineRef = false;
    let sawCrossbeamsTelegraph = false;
    let sawCrossbeamsFired = false;
    let sawCinderZones3 = false;
    let sawCinderResidualVisual = false;
    let sawCinderCleared = false;
    let sawSummon3 = false;

    for (let t = 0; t < 780; t++) {
      const prevSnap = simP1.getSnapshot();
      const prevAttack = prevSnap.boss?.attackKind ?? 'none';
      const prevEnemyBullets = prevSnap.projectiles.filter(
        (pr) => pr.owner === 'enemy',
      ).length;
      const prevEscorts = prevSnap.enemies.filter((e) => !e.isBoss).length;

      simP1.step(IDLE);
      simP1.events.drain();
      const snap = simP1.getSnapshot();
      const bSnap = snap.boss;
      if (!bSnap) break;

      if (bSnap.attackKind === 'lantern_crossbeams') {
        expect(bSnap.pillars!.every((pil) => pil.lit)).toBe(true);
        if (bSnap.aimLines.length >= 4) {
          sawCrossbeamsTelegraph = true;
          if (firstAimLineRef === null) {
            firstAimLineRef = bSnap.aimLines[0];
          } else if (bSnap.aimLines[0] === firstAimLineRef) {
            reusedAimLineRef = true;
          }
        }
      }

      const curEnemyBullets = snap.projectiles.filter(
        (pr) => pr.owner === 'enemy',
      ).length;
      if (
        prevAttack === 'lantern_crossbeams' &&
        bSnap.attackKind === 'none' &&
        curEnemyBullets - prevEnemyBullets >= 4
      ) {
        sawCrossbeamsFired = true;
      }

      if (bSnap.attackKind === 'lantern_cinder_zones') {
        if (
          bSnap.zones &&
          bSnap.zones.length === 3 &&
          bSnap.zones.every((z) => z.radius === THOUSAND_LANTERNS_CINDER_ZONE_RADIUS && !z.active)
        ) {
          sawCinderZones3 = true;
        }
      }

      if (prevAttack === 'lantern_cinder_zones' && bSnap.attackKind === 'none') {
        expect(snap.shockwaves.some((sw) => sw.kind === 'lantern_cinder_burst')).toBe(true);
        if (bSnap.zones && bSnap.zones.length === 3 && bSnap.zones.every((z) => z.active)) {
          sawCinderResidualVisual = true;
        }
      }

      if (sawCinderResidualVisual && (bSnap.zones?.length ?? 0) === 0) {
        sawCinderCleared = true;
      }

      const curEscorts = snap.enemies.filter((e) => !e.isBoss).length;
      if (
        prevAttack === 'summon_minions' &&
        bSnap.attackKind === 'none' &&
        curEscorts - prevEscorts >= 3
      ) {
        sawSummon3 = true;
        break;
      }

      expect(bossP1.bossPhase).toBe(1);
    }

    expect(sawCrossbeamsTelegraph).toBe(true);
    expect(reusedAimLineRef).toBe(true);
    expect(sawCrossbeamsFired).toBe(true);
    expect(sawCinderZones3).toBe(true);
    expect(sawCinderResidualVisual).toBe(true);
    expect(sawCinderCleared).toBe(true);
    expect(sawSummon3).toBe(true);

    // --- B) Controlled A/B on lantern_cinder_zones detonation: stationary player takes single bounded damage; dashing player evades with 0 damage ---
    const runCinderDetonation = (withDashEvade: boolean) => {
      const simCinder = new CombatSim({
        seed: 'boss-n14-dash-evade-cinder',
        night: THOUSAND_LANTERNS_NIGHT,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
      });
      simCinder.events.drain();
      const pd = simCinder.getSnapshot().player;
      const bossCinder = simCinder.spawnBoss(THOUSAND_LANTERNS_ID, pd.x, pd.y - 300);
      // Start directly on lantern_cinder_zones (pattern index 1) with clean player invuln state
      bossCinder.bossPatternIdx = 1;
      bossCinder.aiTimer = 0.05;

      let dashed = false;
      let sawBlast = false;
      let invulnAtBlast = 0;
      let burstDamageEvents: Array<Extract<SimEvent, { type: 'player_damaged' }>> = [];

      for (let t = 0; t < 160; t++) {
        const preSnap = simCinder.getSnapshot();
        const bPre = preSnap.boss!;
        // Keep stray wave enemies away from player so detonation hit/evade is 100% isolated
        for (const en of preSnap.enemies) {
          if (!en.isBoss) en.hp = 0;
        }
        const shouldDash =
          withDashEvade &&
          !dashed &&
          bPre.attackKind === 'lantern_cinder_zones' &&
          bPre.attackTelegraphProgress >= 0.9;
        if (shouldDash) {
          dashed = true;
        }
        simCinder.step({ moveX: 0, moveY: 0, dash: shouldDash });
        const evs = simCinder.events.drain();
        const postSnap = simCinder.getSnapshot();

        if (bPre.attackKind === 'lantern_cinder_zones' && postSnap.boss!.attackKind === 'none') {
          expect(postSnap.shockwaves.some((sw) => sw.kind === 'lantern_cinder_burst')).toBe(true);
          sawBlast = true;
          invulnAtBlast = postSnap.player.invulnTimer;
          burstDamageEvents = evs.filter(
            (e): e is Extract<SimEvent, { type: 'player_damaged' }> =>
              e.type === 'player_damaged',
          );
          break;
        }
      }
      return { dashed, sawBlast, invulnAtBlast, burstDamageEvents };
    };

    const stoodInBlast = runCinderDetonation(false);
    expect(stoodInBlast.sawBlast).toBe(true);
    expect(stoodInBlast.burstDamageEvents).toHaveLength(1);
    expect(stoodInBlast.burstDamageEvents[0].dodged).toBe(false);
    expect(stoodInBlast.burstDamageEvents[0].amount).toBeGreaterThan(0);
    expect(stoodInBlast.burstDamageEvents[0].amount).toBeLessThanOrEqual(40);

    const dashedThroughBlast = runCinderDetonation(true);
    expect(dashedThroughBlast.dashed).toBe(true);
    expect(dashedThroughBlast.sawBlast).toBe(true);
    expect(dashedThroughBlast.invulnAtBlast).toBeGreaterThan(0);
    expect(dashedThroughBlast.burstDamageEvents).toHaveLength(0);

    // --- C) paper_umbrella parries & reflects lantern_crossbeams bullets ---
    const simParry = new CombatSim({
      seed: 'boss-n14-parry-crossbeam',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [makeWeapon('paper_umbrella', 4)],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simParry.events.drain();
    const pp = simParry.getSnapshot().player;
    simParry.spawnBoss(THOUSAND_LANTERNS_ID, pp.x, pp.y - 280);

    let sawParried = false;
    for (let t = 0; t < 260; t++) {
      simParry.step(IDLE);
      const evs = simParry.events.drain();
      const snap = simParry.getSnapshot();
      if (
        snap.projectiles.some(
          (pr) => pr.owner === 'player' && pr.reflected === true && pr.weaponId === 'paper_umbrella',
        ) ||
        evs.some((e) => e.type === 'weapon_fired' && e.weaponId === 'paper_umbrella')
      ) {
        sawParried = true;
        break;
      }
    }
    expect(sawParried).toBe(true);

    // --- D) Escort summon cap strictly enforced at THOUSAND_LANTERNS_MAX_ESCORT_MINIONS (18) ---
    const simCap = new CombatSim({
      seed: 'boss-n14-escort-cap',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    simCap.events.drain();
    const pc = simCap.getSnapshot().player;
    const bossCap = simCap.spawnBoss(THOUSAND_LANTERNS_ID, pc.x, pc.y - 260);
    // Pre-fill 17 escorts -> summon_minions may only add 1 (not 3), staying <= 18!
    for (let k = 0; k < THOUSAND_LANTERNS_MAX_ESCORT_MINIONS - 1; k++) {
      const m = simCap.spawnEnemy('ink_spirit', 120 + k * 24, 120, false);
      m.speed = 0;
    }
    bossCap.bossPatternIdx = 2; // summon_minions
    bossCap.aiTimer = 0.02;
    for (let t = 0; t < 90; t++) {
      const prevAtk = simCap.getSnapshot().boss?.attackKind ?? 'none';
      simCap.step(IDLE);
      simCap.events.drain();
      if (prevAtk === 'summon_minions' && simCap.getSnapshot().boss?.attackKind === 'none') {
        break;
      }
    }
    const escortsAfter = simCap.getSnapshot().enemies.filter((e) => !e.isBoss && e.hp > 0).length;
    expect(escortsAfter).toBe(THOUSAND_LANTERNS_MAX_ESCORT_MINIONS);

    // --- E) Phase 2 upgraded cycle: 4 lit pillars, Wave 2 freeze pause, 5 plum-blossom zones, lantern_ring_salvo ---
    const simP2 = new CombatSim({
      seed: 'boss-n14-p2-cycle-freeze',
      night: THOUSAND_LANTERNS_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simP2.events.drain();
    const p2 = simP2.getSnapshot().player;
    const bossP2 = simP2.spawnBoss(THOUSAND_LANTERNS_ID, p2.x, p2.y - 260);
    pushBossToPhase2AndFinishTransition(simP2, bossP2.x, bossP2.y);

    // 1) Wait for Phase 2 lantern_crossbeams Wave 1 to fire
    let wave1Fired = false;
    let wave1AimSnapshot: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let t = 0; t < 200; t++) {
      const prevSnap = simP2.getSnapshot();
      const prevAtk = prevSnap.boss?.attackKind ?? 'none';
      const prevBullets = prevSnap.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'lantern_crossbeams' && prevSnap.boss!.aimLines.length >= 4) {
        wave1AimSnapshot = prevSnap.boss!.aimLines.map((l) => ({
          x1: l.x1,
          y1: l.y1,
          x2: l.x2,
          y2: l.y2,
        }));
      }
      simP2.step(IDLE);
      simP2.events.drain();
      const snap = simP2.getSnapshot();
      const curBullets = snap.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (prevAtk === 'lantern_crossbeams' && snap.boss!.attackKind === 'none' && curBullets - prevBullets >= 4) {
        wave1Fired = true;
        break;
      }
    }
    expect(wave1Fired).toBe(true);

    // Immediately after Wave 1: staggered Wave 2 aimLines MUST be active and angled differently from Wave 1!
    const afterW1 = simP2.getSnapshot().boss!;
    expect(afterW1.pillars!.every((pil) => pil.lit)).toBe(true);
    expect(afterW1.aimLines.length).toBeGreaterThanOrEqual(4);
    const w1Angle0 = Math.atan2(
      wave1AimSnapshot[0].y2 - wave1AimSnapshot[0].y1,
      wave1AimSnapshot[0].x2 - wave1AimSnapshot[0].x1,
    );
    const w2Angle0 = Math.atan2(
      afterW1.aimLines[0].y2 - afterW1.aimLines[0].y1,
      afterW1.aimLines[0].x2 - afterW1.aimLines[0].x1,
    );
    expect(Math.abs(w2Angle0 - w1Angle0)).toBeGreaterThan(0.05);

    // 2) Freeze Boss for 32 ticks (0.53s > 0.42s Wave 2 delay): Wave 2 MUST stay paused and keep aimLines visible!
    const bulletsBeforeFreeze = simP2
      .getSnapshot()
      .projectiles.filter((pr) => pr.owner === 'enemy').length;
    for (let f = 0; f < 32; f++) {
      bossP2.frozenTimer = 0.35;
      simP2.step(IDLE);
      simP2.events.drain();
      const bFrozen = simP2.getSnapshot().boss!;
      expect(bFrozen.aimLines.length).toBeGreaterThanOrEqual(4);
    }
    const bulletsAfterFreeze = simP2
      .getSnapshot()
      .projectiles.filter((pr) => pr.owner === 'enemy').length;
    // No new enemy bullets spawned by Wave 2 during freeze (existing ones may expire, never jump by >= 4)
    expect(bulletsAfterFreeze).toBeLessThanOrEqual(bulletsBeforeFreeze);

    // 3) Thaw Boss -> Wave 2 fires cleanly!
    bossP2.frozenTimer = 0;
    let wave2Fired = false;
    for (let t = 0; t < 45; t++) {
      const prevB = simP2.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      simP2.step(IDLE);
      simP2.events.drain();
      const curB = simP2.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (curB - prevB >= 4) {
        wave2Fired = true;
        break;
      }
    }
    expect(wave2Fired).toBe(true);

    // 4) Continue Phase 2 cycle to verify 5 plum-blossom cinder zones AND lantern_ring_salvo!
    let sawP2Zones5 = false;
    let sawP2RingSalvo = false;
    for (let t = 0; t < 660; t++) {
      const prevSnap = simP2.getSnapshot();
      const prevAtk = prevSnap.boss?.attackKind ?? 'none';
      const prevBullets = prevSnap.projectiles.filter((pr) => pr.owner === 'enemy').length;

      simP2.step(IDLE);
      simP2.events.drain();

      const snap = simP2.getSnapshot();
      const bSnap = snap.boss!;
      expect(bSnap.pillars!.every((pil) => pil.lit)).toBe(true);

      if (bSnap.attackKind === 'lantern_cinder_zones' && (bSnap.zones?.length ?? 0) === 5) {
        sawP2Zones5 = true;
      }

      const curBullets = snap.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (
        prevAtk === 'lantern_ring_salvo' &&
        bSnap.attackKind === 'none' &&
        curBullets - prevBullets >= 8
      ) {
        sawP2RingSalvo = true;
        break;
      }
    }
    expect(sawP2Zones5).toBe(true);
    expect(sawP2RingSalvo).toBe(true);
  });

  it('awards 120 magnetized ink drops on Thousand Lantern Pavilion kill, clears hazards/bullets, and enters Night 14 shop after 1.5s buffer', () => {
    const sim = new CombatSim({
      seed: 'boss-n14-kill-bounty',
      night: THOUSAND_LANTERNS_NIGHT,
      nightDurationSec: 55,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0, pickupRange: 95 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(THOUSAND_LANTERNS_ID, p.x + 300, p.y);
    boss.bossPhase = 2;
    boss.bossPhaseLockUsed = true;
    boss.hp = 200;

    // Hostile bullet active right before Boss defeat
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x + 120,
      y: p.y,
      vx: -200,
      vy: 0,
      radius: 8,
      damage: 20,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      maxLifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    // Lethal hit on Boss
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 16,
      damage: 800,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    const killEvs = stepAndCollect(sim, 1);
    const killEv = killEvs.find(
      (e): e is Extract<SimEvent, { type: 'enemy_killed' }> =>
        e.type === 'enemy_killed' && e.kind === THOUSAND_LANTERNS_ID,
    );
    expect(killEv).toBeDefined();
    expect(killEv!.elite).toBe(true);

    const postKillSnap = sim.getSnapshot();
    expect(postKillSnap.boss).toBeNull();
    expect(postKillSnap.phase).toBe('combat');
    expect(
      postKillSnap.projectiles.filter((pr) => pr.owner === 'enemy'),
    ).toHaveLength(0);
    expect(postKillSnap.drops).toHaveLength(THOUSAND_LANTERNS_KILL_INK_DROPS);
    expect(postKillSnap.drops.every((d) => d.magnetized === true)).toBe(true);

    // At 1.0s (60 ticks), Night 14's 1.5s victory buffer is STILL active (strictly longer than Paper Judge's 1.0s)
    stepAndCollect(sim, 60);
    expect(sim.getSnapshot().phase).toBe('combat');

    // Finish remaining 0.5s (+2 safety ticks) -> enters Night 14 shop with 120 ink + interest!
    const clearEvs = stepAndCollect(sim, 34);
    const finalSnap = sim.getSnapshot();
    expect(finalSnap.phase).toBe('shop');
    expect(finalSnap.night).toBe(14);
    expect(finalSnap.drops).toHaveLength(0);
    expect(clearEvs.some((e) => e.type === 'night_cleared' && e.night === 14)).toBe(true);
    expect(finalSnap.inkDrops).toBe(
      THOUSAND_LANTERNS_KILL_INK_DROPS + finalSnap.lastInterestEarned,
    );
    expect(finalSnap.lastInterestEarned).toBe(4); // floor(120 / 25) = 4
    expect(finalSnap.inkDrops).toBe(124);

    // Advancing into Night 15 cleanly clears all Boss state
    sim.startNextNight();
    expect(sim.getSnapshot().night).toBe(15);
    expect(sim.getSnapshot().boss).toBeNull();
  });

  it('maintains 100% bit-identical determinism across two independent runs & reset(), and reflects all hazard state in getStateHash()', () => {
    const createRun = () =>
      new CombatSim({
        seed: 'boss-n14-determinism-720',
        night: THOUSAND_LANTERNS_NIGHT,
        startingStats: { maxHp: 50_000, damagePct: 16, critChance: 0.25 },
        startingWeapons: [
          makeWeapon('brush_edge', 4),
          makeWeapon('talisman_dart', 4),
          makeWeapon('paper_umbrella', 3),
          makeWeapon('abacus_bead', 4),
          makeWeapon('lantern_flame', 4),
        ],
      });

    const buildInput = (tick: number, handLen: number): InputFrame => {
      const seg = Math.floor(tick / 48) % 4;
      const moveX = seg === 0 ? 1 : seg === 2 ? -1 : 0;
      const moveY = seg === 1 ? -1 : seg === 3 ? 1 : 0;
      const dash = tick % 90 === 24;
      const castIndices = tick % 105 === 50 && handLen >= 2 ? [0, 1] : undefined;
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
      let sawPhase2 = false;
      let sawZones = false;

      for (let tick = 0; tick < 720; tick++) {
        const frame = buildInput(tick, sim.getCardState().hand.length);
        sim.step(frame);
        evs.push(...sim.events.drain());
        const b = sim.getSnapshot().boss;
        if (b) {
          sawActive = true;
          if (b.phase === 2) sawPhase2 = true;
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
        sawPhase2,
        sawZones,
      };
    };

    const resA = runScript(simA);
    const resB = runScript(simB);

    expect(resA.sawActive).toBe(true);
    expect(resA.sawPhase2).toBe(true);
    expect(resA.sawZones).toBe(true);
    expect(resA.checkpoints).toEqual(resB.checkpoints);
    expect(resA.hash).toBe(resB.hash);
    expect(resA.rng).toBe(resB.rng);
    expect(resA.evs).toEqual(resB.evs);
    expect(resA.boss).toEqual(resB.boss);

    // Reset simA and replay -> MUST match bit-for-bit!
    simA.reset('boss-n14-determinism-720');
    expect(simA.events.drain().some((e) => e.type === 'night_started')).toBe(true);
    const resReset = runScript(simA);
    expect(resReset.checkpoints).toEqual(resA.checkpoints);
    expect(resReset.hash).toBe(resA.hash);
    expect(resReset.rng).toBe(resA.rng);
    expect(resReset.evs).toEqual(resA.evs);
    expect(resReset.boss).toEqual(resA.boss);

    // getStateHash() sensitivity: mutating pillar angle/lit, zone progress, or wave-2 timer MUST alter hash
    const simHash = new CombatSim({
      seed: 'boss-n14-hash-sensitivity',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    simHash.spawnBoss(THOUSAND_LANTERNS_ID);
    const pHash = simHash.getSnapshot().boss!;
    // Advance until zones appear so we can test zone sensitivity too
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
    expect(pHash.pillars).toHaveLength(4);

    const hBase = simHash.getStateHash();
    const internal = simHash as unknown as {
      lanternPillarAngle: number;
      lanternCrossbeamWave2Timer: number;
      lanternPillars: Array<{ lit: boolean }>;
      lanternZones: Array<{ progress: number }>;
    };

    const origAngle = internal.lanternPillarAngle;
    internal.lanternPillarAngle = origAngle + 0.5;
    expect(simHash.getStateHash()).not.toBe(hBase);
    internal.lanternPillarAngle = origAngle;
    expect(simHash.getStateHash()).toBe(hBase);

    const origLit = internal.lanternPillars[0].lit;
    internal.lanternPillars[0].lit = !origLit;
    expect(simHash.getStateHash()).not.toBe(hBase);
    internal.lanternPillars[0].lit = origLit;
    expect(simHash.getStateHash()).toBe(hBase);

    const origZoneProg = internal.lanternZones[0].progress;
    internal.lanternZones[0].progress = origZoneProg + 0.25;
    expect(simHash.getStateHash()).not.toBe(hBase);
    internal.lanternZones[0].progress = origZoneProg;
    expect(simHash.getStateHash()).toBe(hBase);

    const origW2 = internal.lanternCrossbeamWave2Timer;
    internal.lanternCrossbeamWave2Timer = origW2 + 0.3;
    expect(simHash.getStateHash()).not.toBe(hBase);
    internal.lanternCrossbeamWave2Timer = origW2;
    expect(simHash.getStateHash()).toBe(hBase);
  });

  it('renders Thousand Lantern Pavilion architecture, pillars, zones, and 一重檐/二重檐 Boss HUD without affecting Paper Judge', () => {
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    // 1) Night 14 Thousand Lantern Pavilion Phase 1 & Phase 2 HUD & vector pagoda
    const sim14 = new CombatSim({
      seed: 'boss-n14-render',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const boss14 = sim14.spawnBoss(THOUSAND_LANTERNS_ID);
    stepAndCollect(sim14, 75);
    const snap14P1 = sim14.getSnapshot();
    renderer.render(snap14P1, 1 / 60, [], null);

    expect(texts.some((t) => t.text.includes('千灯阁') && t.text.includes('一重檐'))).toBe(
      true,
    );
    const internalRenderer = renderer as unknown as {
      bossPavilionGraphics: { drawOps: number; visible: boolean };
      bossBodySprite: { visible: boolean };
      bossHudBarGraphics: { clearCount: number };
    };
    expect(internalRenderer.bossPavilionGraphics.visible).toBe(true);
    expect(internalRenderer.bossPavilionGraphics.drawOps).toBeGreaterThan(20);
    expect(internalRenderer.bossBodySprite.visible).toBe(false);

    // Dirty-check: steady Night 14 Boss HP across 8 frames does NOT redundantly clear/redraw Boss HUD bar
    const hudClearsBefore = internalRenderer.bossHudBarGraphics.clearCount;
    for (let f = 0; f < 8; f++) {
      renderer.render(snap14P1, 1 / 60, [], null);
    }
    expect(internalRenderer.bossHudBarGraphics.clearCount).toBe(hudClearsBefore);

    // Push to Phase 2 -> HUD switches cleanly to 二重檐 & renders zones/pillars without errors
    pushBossToPhase2AndFinishTransition(sim14, boss14.x, boss14.y);
    // Advance until Phase 2 zones or crossbeams are active and render
    for (let t = 0; t < 240; t++) {
      sim14.step(IDLE);
      sim14.events.drain();
      if ((sim14.getSnapshot().boss?.zones?.length ?? 0) === 5) break;
    }
    renderer.render(sim14.getSnapshot(), 1 / 60, [], null);
    expect(texts.some((t) => t.text.includes('千灯阁') && t.text.includes('二重檐'))).toBe(
      true,
    );

    // 2) Paper Judge rendering remains 100% intact and hides Pavilion layer cleanly
    const sim7 = new CombatSim({
      seed: 'boss-n7-render-compat',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim7.spawnBoss(PAPER_JUDGE_ID);
    renderer.render(sim7.getSnapshot(), 1 / 60, [], null);
    expect(texts.some((t) => t.text.includes('纸面判官') && t.text.includes('一阶'))).toBe(
      true,
    );
    expect(internalRenderer.bossPavilionGraphics.visible).toBe(false);
    expect(internalRenderer.bossBodySprite.visible).toBe(true);

    renderer.destroy();
  });

  it('renders Phase 2 transition banners for Pavilion (二重檐 · 千灯齐明) & Paper Judge (二阶 · 判官提笔), crossbeam tracking-to-lock escalation, warm-gold summon sigils, and offscreen compass', () => {
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const internalRenderer = renderer as unknown as {
      hazardGraphics: { lineOps: number; lineColors: number[]; fillColors: number[] };
      bossPhaseBannerGraphics: { visible: boolean };
      bossPhaseBannerTitleText: { visible: boolean; text: string };
      bossPhaseBannerSubText: { visible: boolean; text: string };
      bossOffscreenGraphics: { visible: boolean; drawOps: number };
    };

    const sim = new CombatSim({
      seed: 'boss-n14-commit-a-visuals',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(THOUSAND_LANTERNS_ID, p.x + 280, p.y);

    // 1) Phase 1 steady: banner hidden
    stepAndCollect(sim, 4);
    renderer.render(sim.getSnapshot(), 1 / 60, [], null);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(false);

    // 2) Offscreen Pavilion activates compass
    const offSnap = sim.getSnapshot();
    const offBossEnt = offSnap.enemies.find((e) => e.id === boss.id)!;
    const origX = offBossEnt.x;
    offBossEnt.x = offSnap.player.x + 920;
    renderer.render(offSnap, 1 / 60, [], null);
    expect(internalRenderer.bossOffscreenGraphics.visible).toBe(true);
    expect(internalRenderer.bossOffscreenGraphics.drawOps).toBeGreaterThan(0);
    offBossEnt.x = origX;

    // 3) Phase 2 transition shows HUD 二重檐觉醒（免伤） & 「二重檐 · 千灯齐明」 banner
    for (let h = 0; h < 2; h++) {
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'ink_bolt',
        x: boss.x,
        y: boss.y,
        vx: 0,
        vy: 0,
        radius: 18,
        damage: 60_000,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 0.5,
        maxLifetime: 0.5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      sim.step(IDLE);
      sim.events.drain();
    }
    stepAndCollect(sim, 10);
    const transSnap = sim.getSnapshot();
    expect(transSnap.boss?.phase).toBe(2);
    expect(transSnap.boss?.phaseTransitionTimer).toBeGreaterThan(0);
    renderer.render(transSnap, 1 / 60, [], null);
    expect(
      texts.some((t) => t.text === '灯魇 · 千灯阁 · 二重檐觉醒（免伤）'),
    ).toBe(true);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(true);
    expect(internalRenderer.bossPhaseBannerTitleText.text).toBe('「二重檐 · 千灯齐明」');
    expect(internalRenderer.bossPhaseBannerSubText.text).toContain('四柱齐燃');

    // Finish P2 transition -> banner hides cleanly
    stepAndCollect(sim, Math.ceil(THOUSAND_LANTERNS_PHASE_TRANSITION_SEC * 60) + 2);
    const p2ReadySnap = sim.getSnapshot();
    renderer.render(p2ReadySnap, 1 / 60, [], null);
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(false);

    // 4) lantern_crossbeams dashed (< 60%) vs locked (>= 60%) + summon_minions zero danger-red
    const baseLine = { x1: p.x - 320, y1: p.y, x2: p.x + 320, y2: p.y, progress: 0.3 };
    const trackBefore = internalRenderer.hazardGraphics.lineOps;
    renderer.render(
      {
        ...p2ReadySnap,
        boss: {
          ...p2ReadySnap.boss!,
          attackKind: 'lantern_crossbeams',
          attackTelegraphProgress: 0.3,
          aimLines: [baseLine],
          zones: [],
        },
      },
      1 / 60,
      [],
      null,
    );
    const trackDelta = internalRenderer.hazardGraphics.lineOps - trackBefore;

    const lockBefore = internalRenderer.hazardGraphics.lineOps;
    renderer.render(
      {
        ...p2ReadySnap,
        boss: {
          ...p2ReadySnap.boss!,
          attackKind: 'lantern_crossbeams',
          attackTelegraphProgress: 0.78,
          aimLines: [{ ...baseLine, progress: 0.78 }],
          zones: [],
        },
      },
      1 / 60,
      [],
      null,
    );
    const lockDelta = internalRenderer.hazardGraphics.lineOps - lockBefore;
    expect(trackDelta).toBeGreaterThan(lockDelta);

    renderer.render(
      {
        ...p2ReadySnap,
        boss: {
          ...p2ReadySnap.boss!,
          attackKind: 'summon_minions',
          attackTelegraphProgress: 0.5,
          aimLines: [],
          zones: [],
        },
      },
      1 / 60,
      [],
      null,
    );
    expect(internalRenderer.hazardGraphics.lineColors).not.toContain(0xc03024);
    expect(internalRenderer.hazardGraphics.fillColors).not.toContain(0xc03024);

    // 5) Night 7 Paper Judge Phase 2 transition shows unified 「二阶 · 判官提笔」 banner
    const sim7 = new CombatSim({
      seed: 'boss-n7-banner-compat',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const b7 = sim7.spawnBoss(PAPER_JUDGE_ID);
    const judgeSnap = sim7.getSnapshot();
    renderer.render(
      {
        ...judgeSnap,
        boss: {
          ...judgeSnap.boss!,
          enemyId: b7.id,
          phase: 2,
          phaseTransitionTimer: 0.5,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.4,
        },
      },
      1 / 60,
      [],
      null,
    );
    expect(internalRenderer.bossPhaseBannerGraphics.visible).toBe(true);
    expect(internalRenderer.bossPhaseBannerTitleText.text).toBe('「二阶 · 判官提笔」');

    renderer.destroy();
  });

  it('dispatches edge-triggered Night 14 Thousand Lantern Pavilion synth cues (entrance, P2 swell, 60% beam lock, W1/W2 whips, ring windup, 145px summon dedup)', () => {
    const audio = new SynthAudio();
    const entranceSpy = vi.spyOn(audio, 'playPavilionEntrance');
    const swellSpy = vi.spyOn(audio, 'playPavilionTransitionSwell');
    const lockSpy = vi.spyOn(audio, 'playBossFanLock');
    const whipSpy = vi.spyOn(audio, 'playBossFanWhip');
    const ringSpy = vi.spyOn(audio, 'playPavilionRingWindup');
    const summonSpy = vi.spyOn(audio, 'playBossSummonChant');
    const watchmanGongSpy = vi.spyOn(audio, 'playWatchmanGong');

    const makeSnap = (
      overrides: Partial<NonNullable<ReturnType<CombatSim['getSnapshot']>['boss']>> = {},
    ): NonNullable<ReturnType<CombatSim['getSnapshot']>['boss']> => ({
      enemyId: 4401,
      bossId: THOUSAND_LANTERNS_ID,
      nameZh: THOUSAND_LANTERNS_NAME_ZH,
      hp: 80_000,
      maxHp: 80_000,
      phase: 1,
      maxPhases: 2,
      phaseTransitionTimer: 0,
      attackKind: 'none',
      attackTelegraphProgress: 0,
      aimLines: [],
      ...overrides,
    });

    // 1) Entrance once per enemyId
    audio.handleBossState(makeSnap());
    audio.handleBossState(makeSnap());
    expect(entranceSpy).toHaveBeenCalledTimes(1);

    // 2) Crossbeam 60% lock + Wave 1 & Wave 2 whips
    audio.handleBossState(
      makeSnap({
        attackKind: 'lantern_crossbeams',
        attackTelegraphProgress: 0.45,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 0, progress: 0.45 }],
      }),
    );
    expect(lockSpy).toHaveBeenCalledTimes(0);

    audio.handleBossState(
      makeSnap({
        attackKind: 'lantern_crossbeams',
        attackTelegraphProgress: 0.64,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 0, progress: 0.64 }],
      }),
    );
    expect(lockSpy).toHaveBeenCalledTimes(1);

    audio.handleBossState(
      makeSnap({
        phase: 2,
        attackKind: 'none',
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 10, progress: 0.1 }],
      }),
    );
    expect(whipSpy).toHaveBeenLastCalledWith(false);

    audio.handleBossState(makeSnap({ phase: 2, attackKind: 'none', aimLines: [] }));
    expect(whipSpy).toHaveBeenLastCalledWith(true);

    // 3) Phase 2 awakening swell fires once
    audio.handleBossState(
      makeSnap({
        phase: 2,
        phaseTransitionTimer: 1.0,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.2,
      }),
    );
    audio.handleBossState(
      makeSnap({
        phase: 2,
        phaseTransitionTimer: 0.5,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.6,
      }),
    );
    expect(swellSpy).toHaveBeenCalledTimes(1);

    // 4) Lantern ring windup fires once on rising edge
    audio.handleBossState(
      makeSnap({ phase: 2, attackKind: 'lantern_ring_salvo', attackTelegraphProgress: 0.1 }),
    );
    audio.handleBossState(
      makeSnap({ phase: 2, attackKind: 'lantern_ring_salvo', attackTelegraphProgress: 0.6 }),
    );
    expect(ringSpy).toHaveBeenCalledTimes(1);

    // 5) Summon completion plays chant and dedups 145px Pavilion gong_pulse without swallowing 240px Watchman gong
    audio.handleBossState(
      makeSnap({ phase: 2, attackKind: 'summon_minions', attackTelegraphProgress: 0.8 }),
    );
    audio.handleBossState(makeSnap({ phase: 2, attackKind: 'none' }));
    expect(summonSpy).toHaveBeenCalledTimes(1);
    audio.handleShockwaves([
      { id: 710, kind: 'gong_pulse', x: 700, y: 500, radius: 145, timer: 0.45, duration: 0.45 },
      { id: 711, kind: 'gong_pulse', x: 500, y: 500, radius: 240, timer: 0.45, duration: 0.45 },
    ]);
    expect(watchmanGongSpy).toHaveBeenCalledTimes(1);

    // 6) resetTransient allows fresh run entrance
    audio.resetTransient();
    audio.handleBossState(makeSnap());
    expect(entranceSpy).toHaveBeenCalledTimes(2);
  });

  it('sweeps hostile enemy bullets on Phase 2 transitions (Pavilion & Paper Judge), opens 0.90s 「灯熄露绽 · 易伤+20%」 with 1.20x amp / 35% cap / freeze pause / hash / label, tightens cinder rim, and enforces >= 72px summon mirror', () => {
    expect(THOUSAND_LANTERNS_EXPOSE_DURATION_SEC).toBe(0.9);
    expect(THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT).toBe(1.2);

    // 1) Paper Judge Phase 2 transition also sweeps hostile enemy bullets (preserving player projectiles)
    const sim7 = new CombatSim({
      seed: 'boss-n7-p2-sweep',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    sim7.events.drain();
    const p7 = sim7.getSnapshot().player;
    const judge = sim7.spawnBoss(PAPER_JUDGE_ID, p7.x + 220, p7.y);
    sim7.spawnProjectile({
      owner: 'enemy',
      x: p7.x + 120,
      y: p7.y,
      vx: -10,
      vy: 0,
      radius: 8,
      damage: 18,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim7.spawnProjectile({
      owner: 'player',
      weaponId: 'talisman_dart',
      x: p7.x - 200,
      y: p7.y - 100,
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
    for (let h = 0; h < 2; h++) {
      sim7.spawnProjectile({
        owner: 'player',
        weaponId: 'ink_bolt',
        x: judge.x,
        y: judge.y,
        vx: 0,
        vy: 0,
        radius: 18,
        damage: 25_000,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 0.5,
        maxLifetime: 0.5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      stepAndCollect(sim7, 1);
    }
    expect(sim7.getSnapshot().boss!.phase).toBe(2);
    expect(sim7.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy')).toHaveLength(0);
    expect(sim7.getSnapshot().projectiles.filter((pr) => pr.owner === 'player')).toHaveLength(1);

    // 2) Pavilion P1 lantern_crossbeams opens exact 0.90s 「灯熄露绽」 + freeze pause + hash sensitivity + renderer label + audio chime
    const sim = new CombatSim({
      seed: 'boss-n14-expose-and-sweep',
      night: THOUSAND_LANTERNS_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0, damagePct: 1.0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player as { x: number; y: number; radius: number };
    const boss = sim.spawnBoss(THOUSAND_LANTERNS_ID, p.x + 250, p.y);
    boss.bossPatternIdx = 0; // lantern_crossbeams
    boss.aiTimer = 0.02;

    let sawP1Expose = false;
    for (let t = 0; t < 120; t++) {
      const prevAtk = sim.getSnapshot().boss?.attackKind ?? 'none';
      sim.step(IDLE);
      sim.events.drain();
      const b = sim.getSnapshot().boss!;
      if (prevAtk === 'lantern_crossbeams' && b.attackKind === 'none') {
        expect(b.exposeTimer).toBeCloseTo(THOUSAND_LANTERNS_EXPOSE_DURATION_SEC, 4);
        expect(b.exposeDuration).toBe(THOUSAND_LANTERNS_EXPOSE_DURATION_SEC);
        sawP1Expose = true;
        break;
      }
    }
    expect(sawP1Expose).toBe(true);

    // Freeze pauses exposeTimer & boss stays rooted
    const bx0 = boss.x;
    const by0 = boss.y;
    const exp0 = sim.getSnapshot().boss!.exposeTimer!;
    boss.frozenTimer = 0.25;
    stepAndCollect(sim, 6);
    expect(sim.getSnapshot().boss!.exposeTimer).toBeCloseTo(exp0, 5);
    expect(boss.x).toBeCloseTo(bx0, 4);
    expect(boss.y).toBeCloseTo(by0, 4);
    boss.frozenTimer = 0;

    // Hash sensitivity on bossRuntime.exposeTimer
    const hBase = sim.getStateHash();
    const internal = sim as unknown as { bossRuntime: { exposeTimer: number } };
    const origExp = internal.bossRuntime.exposeTimer;
    internal.bossRuntime.exposeTimer = origExp - 0.15;
    expect(sim.getStateHash()).not.toBe(hBase);
    internal.bossRuntime.exposeTimer = origExp;
    expect(sim.getStateHash()).toBe(hBase);

    // Renderer draws 「灯熄露绽 · 易伤+20%」 label & SynthAudio fires rising-edge expose chime
    const { scene, texts } = createStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const expSnap = sim.getSnapshot();
    renderer.render(expSnap, 1 / 60, [], null);
    expect(texts.some((t) => t.visible && t.text === '「灯熄露绽 · 易伤+20%」')).toBe(true);
    renderer.destroy();

    const audio = new SynthAudio();
    const chimeSpy = vi.spyOn(audio, 'playBossExposeChime');
    audio.handleBossState(expSnap.boss);
    audio.handleBossState(expSnap.boss);
    expect(chimeSpy).toHaveBeenCalledTimes(1);

    // 3) 1.20x damage amp (10,000 -> 12,000), Phase 2 lock at exact 40,000 clears exposeTimer & sweeps hostile enemy bullets!
    const hpBeforeAmp = boss.hp;
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 18,
      damage: 10_000,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    stepAndCollect(sim, 1);
    expect(hpBeforeAmp - boss.hp).toBe(12_000);

    // Trigger Phase 2 with enemy bullets on screen -> enemy bullets swept & expose cleared!
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x + 120,
      y: p.y,
      vx: -10,
      vy: 0,
      radius: 8,
      damage: 20,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    for (let h = 0; h < 2; h++) {
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'ink_bolt',
        x: boss.x,
        y: boss.y,
        vx: 0,
        vy: 0,
        radius: 18,
        damage: 25_000,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 0.5,
        maxLifetime: 0.5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      stepAndCollect(sim, 1);
      if (sim.getSnapshot().boss!.phase === 2) break;
    }
    expect(boss.hp).toBe(40_000);
    expect(sim.getSnapshot().boss!.phase).toBe(2);
    expect(sim.getSnapshot().boss!.exposeTimer).toBe(0);
    expect(sim.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy')).toHaveLength(0);

    // Finish P2 transition -> verify P2 lantern_ring_salvo exposes ONLY after Wave 2 AND respects 35% cap (28,000)!
    stepAndCollect(sim, Math.ceil(THOUSAND_LANTERNS_PHASE_TRANSITION_SEC * 60) + 2);
    boss.bossPatternIdx = 2; // lantern_ring_salvo in LANTERN_P2_PATTERNS
    boss.aiTimer = 0.02;
    let ringWaves = 0;
    let sawRingW2Expose = false;
    for (let t = 0; t < 160; t++) {
      const prevB = sim.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy').length;
      sim.step(IDLE);
      sim.events.drain();
      const cur = sim.getSnapshot();
      const curB = cur.projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (curB - prevB >= 8) {
        ringWaves += 1;
        if (ringWaves === 1) {
          expect(cur.boss!.exposeTimer).toBe(0);
        } else {
          expect(cur.boss!.exposeTimer).toBeCloseTo(THOUSAND_LANTERNS_EXPOSE_DURATION_SEC, 4);
          sawRingW2Expose = true;
          break;
        }
      }
    }
    expect(ringWaves).toBe(2);
    expect(sawRingW2Expose).toBe(true);

    // 35% single-hit cap strictly enforced even under 1.20x expose amplification (26k * 1.2 = 31.2k -> capped to 28,000)
    boss.hp = 40_000;
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 18,
      damage: 26_000,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    stepAndCollect(sim, 1);
    expect(40_000 - boss.hp).toBe(28_000);

    // 4) Tightened lantern_cinder_zones rim (z.radius + p.radius * 0.45): r + 0.7*pR safe, r + 0.3*pR hits
    const testCinderRim = (distFromCenter: number) => {
      const simC = new CombatSim({
        seed: 'boss-n14-cinder-rim',
        night: THOUSAND_LANTERNS_NIGHT,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
      });
      simC.events.drain();
      const pc = simC.getSnapshot().player as { x: number; y: number; radius: number };
      const bc = simC.spawnBoss(THOUSAND_LANTERNS_ID, pc.x + 280, pc.y);
      bc.bossPatternIdx = 1; // lantern_cinder_zones
      bc.aiTimer = 0.02;

      let z0: { x: number; y: number; radius: number } | null = null;
      for (let t = 0; t < 20; t++) {
        simC.step(IDLE);
        simC.events.drain();
        const z = simC.getSnapshot().boss?.zones?.[0];
        if (z) {
          z0 = { x: z.x, y: z.y, radius: z.radius };
          break;
        }
      }
      expect(z0).not.toBeNull();
      const zones = simC.getSnapshot().boss!.zones!;
      let tx = z0!.x + distFromCenter;
      let ty = z0!.y;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const cx = z0!.x + Math.cos(a) * distFromCenter;
        const cy = z0!.y + Math.sin(a) * distFromCenter;
        if (zones.slice(1).every((oz) => Math.hypot(cx - oz.x, cy - oz.y) > oz.radius + 40)) {
          tx = cx;
          ty = cy;
          break;
        }
      }
      let dmgCount = 0;
      for (let t = 0; t < 120; t++) {
        pc.x = tx;
        pc.y = ty;
        const preAtk = simC.getSnapshot().boss?.attackKind ?? 'none';
        simC.step(IDLE);
        const evs = simC.events.drain();
        if (preAtk === 'lantern_cinder_zones' && simC.getSnapshot().boss?.attackKind === 'none') {
          dmgCount = evs.filter((e) => e.type === 'player_damaged').length;
          break;
        }
      }
      return dmgCount;
    };
    const pR = p.radius;
    expect(testCinderRim(THOUSAND_LANTERNS_CINDER_ZONE_RADIUS + pR * 0.7)).toBe(0);
    expect(testCinderRim(THOUSAND_LANTERNS_CINDER_ZONE_RADIUS + pR * 0.3)).toBe(1);

    // 5) Anti-point-blank >= 72px mirror on Pavilion summon_minions
    const simM = new CombatSim({
      seed: 'boss-n14-summon-mirror',
      night: THOUSAND_LANTERNS_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
    });
    simM.events.drain();
    const pm = simM.getSnapshot().player as { x: number; y: number };
    const bm = simM.spawnBoss(THOUSAND_LANTERNS_ID, 800, 600);
    bm.bossPatternIdx = 2; // summon_minions in LANTERN_P1_PATTERNS
    bm.aiTimer = 0.02;
    let summoned = false;
    for (let t = 0; t < 100; t++) {
      const preAtk = simM.getSnapshot().boss?.attackKind ?? 'none';
      if (preAtk === 'summon_minions' && simM.getSnapshot().boss!.attackTelegraphProgress > 0.8) {
        const aToP = Math.atan2(pm.y - bm.y, pm.x - bm.x);
        const rawA = aToP + Math.PI * 0.5;
        pm.x = bm.x + Math.cos(rawA) * (bm.radius + 46);
        pm.y = bm.y + Math.sin(rawA) * (bm.radius + 46);
      }
      simM.step(IDLE);
      simM.events.drain();
      if (preAtk === 'summon_minions' && simM.getSnapshot().boss?.attackKind === 'none') {
        const escorts = simM.getSnapshot().enemies.filter((e) => !e.isBoss && e.hp > 0);
        expect(escorts.length).toBeGreaterThanOrEqual(3);
        for (const es of escorts) {
          expect(Math.hypot(es.x - pm.x, es.y - pm.y)).toBeGreaterThanOrEqual(71.5);
        }
        summoned = true;
        break;
      }
    }
    expect(summoned).toBe(true);
  });

  it('Night 14 Pavilion impact feel: expose-punish hitstop/ring/HUD kick, Phase-2 Beat-2 4-pillar ignition, debounced cinder trauma & kill climax', () => {
    const { scene } = createStubScene(1280, 720);
    const sim = new CombatSim({
      seed: 'n14-impact-feel',
      night: THOUSAND_LANTERNS_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
    });
    const bossEntity = sim.spawnBoss(THOUSAND_LANTERNS_ID);
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      sim.arena,
    );
    const dt = 1 / 60;
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);
    renderer.render(sim.getSnapshot(), dt, [], null);

    const internal = renderer as unknown as {
      hitstopTimer: number;
      trauma: number;
      bossHitRecoilStrength: number;
      bossImpactRingTimer: number;
      bossImpactRingIsExpose: boolean;
      bossPhaseSealRingTimer: number;
      bossHudShakeTimer: number;
      bossHudFlashTimer: number;
      pavilionTransitionIgnitionTriggered: boolean;
      lastBossTitleStr: string;
    };

    const mkBossSnap = (
      overrides: Partial<BossStateSnapshot> = {},
    ): BossStateSnapshot => ({
      ...sim.getSnapshot().boss!,
      ...overrides,
    });

    // 1. 「灯熄露绽」 expose-window spell punish: forced >= 0.06s hitstop, golden ring, HUD kick & title accent
    const exposedBoss = mkBossSnap({
      exposeTimer: 0.72,
      exposeDuration: THOUSAND_LANTERNS_EXPOSE_DURATION_SEC,
    });
    renderer.onSimEvents(
      [
        {
          type: 'damage_dealt',
          tick: 1,
          enemyId: bossEntity.id,
          amount: 12_000,
          crit: false,
          isSpell: true,
          element: 'ember',
          x: bossEntity.x,
          y: bossEntity.y,
        },
      ],
      exposedBoss,
    );
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.06);
    expect(internal.bossImpactRingTimer).toBeGreaterThan(0);
    expect(internal.bossImpactRingIsExpose).toBe(true);
    expect(internal.bossHitRecoilStrength).toBeGreaterThanOrEqual(0.85);
    expect(internal.bossHudShakeTimer).toBeGreaterThan(0);
    expect(internal.bossHudFlashTimer).toBeGreaterThan(0);
    renderer.render({ ...sim.getSnapshot(), boss: exposedBoss }, dt, [], null);
    expect(internal.lastBossTitleStr).toContain('露绽易伤');

    // 2. Phase 2 Beat-2 「二重檐 · 四柱齐燃」: not triggered at p=0.35, triggers once at p=0.60 with trauma & seal ring
    internal.trauma = 0;
    internal.bossPhaseSealRingTimer = 0;
    renderer.render(
      {
        ...sim.getSnapshot(),
        boss: mkBossSnap({
          phase: 2,
          phaseTransitionTimer: 0.8,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.35,
        }),
      },
      dt,
      [],
      null,
    );
    expect(internal.pavilionTransitionIgnitionTriggered).toBe(false);

    renderer.render(
      {
        ...sim.getSnapshot(),
        boss: mkBossSnap({
          phase: 2,
          phaseTransitionTimer: 0.5,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.6,
        }),
      },
      dt,
      [],
      null,
    );
    expect(internal.pavilionTransitionIgnitionTriggered).toBe(true);
    expect(internal.trauma).toBeGreaterThanOrEqual(0.42);
    expect(internal.bossPhaseSealRingTimer).toBeGreaterThan(0);

    // 3. Simultaneous 5-zone lantern_cinder_burst detonations produce ONE debounced trauma pulse (not 5x stacked) & respect shakeScale=0
    internal.trauma = 0;
    const fiveBlasts = [1, 2, 3, 4, 5].map((id) => ({
      id: 8000 + id,
      kind: 'lantern_cinder_burst' as const,
      x: bossEntity.x + id * 30,
      y: bossEntity.y,
      radius: THOUSAND_LANTERNS_CINDER_ZONE_RADIUS,
      timer: 0.38,
      duration: 0.42,
    }));
    renderer.render(
      { ...sim.getSnapshot(), shockwaves: fiveBlasts },
      dt,
      [],
      null,
    );
    expect(internal.trauma).toBeGreaterThanOrEqual(0.28);
    expect(internal.trauma).toBeLessThan(0.45); // strictly debounced to 1 pulse!

    renderer.setShakeScale(0);
    renderer.render(
      {
        ...sim.getSnapshot(),
        shockwaves: [{ ...fiveBlasts[0]!, id: 8099 }],
      },
      0.25,
      [],
      null,
    );
    expect(internal.trauma).toBe(0);
    renderer.setShakeScale(1);

    // 4. Pavilion kill climax: >= 0.11s forced hitstop + golden seal-shatter wave
    internal.hitstopTimer = 0;
    internal.bossPhaseSealRingTimer = 0;
    renderer.onSimEvents(
      [
        {
          type: 'enemy_killed',
          tick: 10,
          enemyId: bossEntity.id,
          kind: THOUSAND_LANTERNS_ID,
          elite: true,
          x: bossEntity.x,
          y: bossEntity.y,
        },
      ],
      mkBossSnap({ hp: 0 }),
    );
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.11);
    expect(internal.bossPhaseSealRingTimer).toBeGreaterThan(0);
  });

  it('Night 14 Pavilion impact audio: dispatches Phase-2 Beat-2 four-pillar ignite, dedicated cinder burst (split from heavy blast) & defeat finale', () => {
    const audio = new SynthAudio();
    const swellSpy = vi.spyOn(audio, 'playPavilionTransitionSwell');
    const igniteSpy = vi.spyOn(audio, 'playPavilionFourPillarIgnite');
    const cinderSpy = vi.spyOn(audio, 'playPavilionCinderBurst');
    const heavyBlastSpy = vi.spyOn(audio, 'playHeavyBlast');
    const defeatSpy = vi.spyOn(audio, 'playPavilionDefeat');

    const baseBoss: BossStateSnapshot = {
      enemyId: 1414,
      bossId: THOUSAND_LANTERNS_ID,
      nameZh: '千灯阁',
      hp: 40_000,
      maxHp: 80_000,
      phase: 1,
      maxPhases: 2,
      phaseTransitionTimer: 0,
      attackKind: 'none',
      attackTelegraphProgress: 0,
      aimLines: [],
      pillars: [],
      zones: [],
      exposeTimer: 0,
      exposeDuration: THOUSAND_LANTERNS_EXPOSE_DURATION_SEC,
    };

    // Beat-1 swell at p=0.10, Beat-2 four-pillar ignite once at p>=0.56
    audio.handleBossState(baseBoss, 'combat');
    audio.handleBossState(
      { ...baseBoss, phase: 2, phaseTransitionTimer: 1.1, attackKind: 'phase_transition', attackTelegraphProgress: 0.1 },
      'combat',
    );
    expect(swellSpy).toHaveBeenCalledTimes(1);
    expect(igniteSpy).toHaveBeenCalledTimes(0);

    audio.handleBossState(
      { ...baseBoss, phase: 2, phaseTransitionTimer: 0.5, attackKind: 'phase_transition', attackTelegraphProgress: 0.6 },
      'combat',
    );
    audio.handleBossState(
      { ...baseBoss, phase: 2, phaseTransitionTimer: 0.25, attackKind: 'phase_transition', attackTelegraphProgress: 0.8 },
      'combat',
    );
    expect(swellSpy).toHaveBeenCalledTimes(1);
    expect(igniteSpy).toHaveBeenCalledTimes(1);

    // lantern_cinder_burst routes to playPavilionCinderBurst (NOT generic playHeavyBlast!)
    audio.handleShockwaves([
      {
        id: 7001,
        kind: 'lantern_cinder_burst',
        x: 600,
        y: 600,
        radius: THOUSAND_LANTERNS_CINDER_ZONE_RADIUS,
        timer: 0.4,
        duration: 0.42,
      },
    ]);
    expect(cinderSpy).toHaveBeenCalledTimes(1);
    expect(heavyBlastSpy).toHaveBeenCalledTimes(0);

    // Pavilion defeat finale
    audio.handleEvents(
      [{ type: 'enemy_killed', tick: 99, enemyId: 1414, kind: THOUSAND_LANTERNS_ID, elite: true, x: 600, y: 600 }],
      undefined,
      { ...baseBoss, hp: 0 },
    );
    expect(defeatSpy).toHaveBeenCalledTimes(1);

    audio.destroy();
  });
});
