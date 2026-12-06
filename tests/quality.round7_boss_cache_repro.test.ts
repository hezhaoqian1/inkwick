import { describe, expect, it } from 'vitest';
import {
  CombatSim,
  INK_SEA_LORD_MAX_HP,
  type BossStateSnapshot,
} from '../src/sim/combat';
import type { InputFrame } from '../src/sim/contracts';

const IDLE_INPUT: InputFrame = { moveX: 0, moveY: 0, dash: false };

function createNight20Sim(seed: string): CombatSim {
  return new CombatSim({
    seed,
    night: 20,
    nightDurationSec: 120,
    startingWeapons: [],
    startingStats: { maxHp: 99_999 },
    pauseAutoDrawInitially: true,
  });
}

function requireBoss(boss: BossStateSnapshot | null): BossStateSnapshot {
  expect(boss).not.toBeNull();
  if (boss === null) {
    throw new Error('Expected active boss snapshot to be non-null');
  }
  return boss;
}

describe('[R7-00 P1] bossSnapshotCache consecutive-tick non-aliasing & 2-slot ping-pong contract', () => {
  it('preserves same-tick cache reuse guardrail ([R5-04]) across repeated getSnapshot() reads', () => {
    const judgeSim = new CombatSim({
      seed: 'r700-same-tick-judge',
      night: 7,
      startingWeapons: [],
      pauseAutoDrawInitially: true,
    });
    judgeSim.spawnBoss('paper_judge');
    const j1 = requireBoss(judgeSim.getSnapshot().boss);
    const j2 = judgeSim.getSnapshot().boss;
    expect(j2).toBe(j1);

    const seaSim = createNight20Sim('r700-same-tick-sea');
    seaSim.spawnBoss('ink_sea_lord');
    const s1 = requireBoss(seaSim.getSnapshot().boss);
    const s2 = seaSim.getSnapshot().boss;
    expect(s2).toBe(s1);

    seaSim.step(IDLE_INPUT);
    const s3 = requireBoss(seaSim.getSnapshot().boss);
    const s4 = seaSim.getSnapshot().boss;
    expect(s4).toBe(s3);
  });

  it('does not alias pre/post boss snapshots across a single Night 20 sim.step() when hp and inkSeaInset change', () => {
    const sim = createNight20Sim('r700-single-step-alias');
    const bossEntity = sim.spawnBoss('ink_sea_lord');

    const pre = sim.getSnapshot();
    const preBoss = requireBoss(pre.boss);
    const savedHp = preBoss.hp;
    const savedInset = preBoss.inkSeaInset;
    expect(savedHp).toBe(INK_SEA_LORD_MAX_HP);
    expect(savedInset).toBe(0);

    // Chip HP on the next tick (far above Phase 2 threshold 2/3 * 900_000)
    const nextHp = savedHp - 5_000;
    bossEntity.hp = nextHp;

    sim.step(IDLE_INPUT);
    const post = sim.getSnapshot();
    const postBoss = requireBoss(post.boss);

    expect(preBoss).not.toBe(postBoss);
    expect(preBoss.hp).toBe(savedHp);
    expect(postBoss.hp).toBe(nextHp);
    expect(preBoss.inkSeaInset).toBe(0);
    expect(postBoss.inkSeaInset).toBeDefined();
    expect(postBoss.inkSeaInset ?? 0).toBeGreaterThan(0);
  });

  it('preserves pre.boss attackKind, attackTelegraphProgress, and hp across ink_tide_surge -> none resolution', () => {
    const sim = createNight20Sim('r700-ink-tide-surge-transition');
    const bossEntity = sim.spawnBoss('ink_sea_lord');

    interface MidTelegraphCheck {
      readonly aliased: boolean;
      readonly savedProgress: number;
      readonly preProgressAfterPost: number;
      readonly postProgress: number;
      readonly savedHp: number;
      readonly preHpAfterPost: number;
      readonly postHp: number;
    }

    let midCheck: MidTelegraphCheck | null = null;
    let sawTransition = false;
    let transitionPre: BossStateSnapshot | null = null;
    let transitionPost: BossStateSnapshot | null = null;
    let transitionSavedProgress = 0;
    let transitionSavedHp = 0;

    // P1 Ink Sea Lord naturally cycles abyss_tendril_cross -> expose -> ink_tide_surge (~267 ticks total)
    for (let i = 0; i < 600; i++) {
      const pre = sim.getSnapshot();
      const preBoss = requireBoss(pre.boss);
      const savedKind = preBoss.attackKind;
      const savedProgress = preBoss.attackTelegraphProgress;
      const savedHp = preBoss.hp;

      if (savedKind === 'ink_tide_surge') {
        // 66 ticks * 100 = 6_600 HP total (<1% of 900_000 maxHp, stays in Phase 1)
        bossEntity.hp = savedHp - 100;
      }

      sim.step(IDLE_INPUT);
      const post = sim.getSnapshot();
      expect(post.phase).toBe('combat');
      const postBoss = requireBoss(post.boss);

      if (
        midCheck === null &&
        savedKind === 'ink_tide_surge' &&
        postBoss.attackKind === 'ink_tide_surge' &&
        postBoss.attackTelegraphProgress > savedProgress
      ) {
        midCheck = {
          aliased: preBoss === postBoss,
          savedProgress,
          preProgressAfterPost: preBoss.attackTelegraphProgress,
          postProgress: postBoss.attackTelegraphProgress,
          savedHp,
          preHpAfterPost: preBoss.hp,
          postHp: postBoss.hp,
        };
      }

      if (savedKind === 'ink_tide_surge' && postBoss.attackKind === 'none') {
        sawTransition = true;
        transitionPre = preBoss;
        transitionPost = postBoss;
        transitionSavedProgress = savedProgress;
        transitionSavedHp = savedHp;
        break;
      }
    }

    expect(sawTransition).toBe(true);
    const preSnap = requireBoss(transitionPre);
    const postSnap = requireBoss(transitionPost);

    expect(preSnap).not.toBe(postSnap);
    expect(preSnap.attackKind).toBe('ink_tide_surge');
    expect(preSnap.attackTelegraphProgress).toBe(transitionSavedProgress);
    expect(preSnap.attackTelegraphProgress).toBeGreaterThan(0);
    expect(preSnap.hp).toBe(transitionSavedHp);

    expect(postSnap.attackKind).toBe('none');
    expect(postSnap.attackTelegraphProgress).toBe(0);
    expect(postSnap.hp).toBe(transitionSavedHp - 100);

    expect(midCheck).not.toBeNull();
    if (midCheck !== null) {
      expect(midCheck.aliased).toBe(false);
      expect(midCheck.preProgressAfterPost).toBe(midCheck.savedProgress);
      expect(midCheck.postProgress).toBeGreaterThan(midCheck.savedProgress);
      expect(midCheck.preHpAfterPost).toBe(midCheck.savedHp);
      expect(midCheck.postHp).toBe(midCheck.savedHp - 100);
    }
  });

  it('bounds boss snapshot object references to a 2-slot ping-pong cache across 6 consecutive ticks', () => {
    const sim = createNight20Sim('r700-ping-pong-ceiling');
    sim.spawnBoss('ink_sea_lord');

    const history: BossStateSnapshot[] = [];
    for (let i = 0; i < 6; i++) {
      sim.step(IDLE_INPUT);
      const snap = requireBoss(sim.getSnapshot().boss);
      expect(sim.getSnapshot().boss).toBe(snap);
      history.push(snap);
    }

    const distinctRefs = new Set<BossStateSnapshot>(history);
    expect(distinctRefs.size).toBe(2);

    for (let i = 1; i < history.length; i++) {
      expect(history[i]).not.toBe(history[i - 1]);
    }
    for (let i = 2; i < history.length; i++) {
      expect(history[i]).toBe(history[i - 2]);
    }
  });

  it('resets boss snapshot cache slots and nested telemetry arrays across CombatSim.reset() without cross-run bleed', () => {
    const sim = createNight20Sim('r700-reset-clean');

    // Run 1: drive Ink Sea Lord into active ink_tide_surge so both ping-pong slots hold mutated fields + zones
    const boss1 = sim.spawnBoss('ink_sea_lord');
    let enteredTideSurge = false;
    for (let i = 0; i < 600; i++) {
      sim.step(IDLE_INPUT);
      const snap = requireBoss(sim.getSnapshot().boss);
      if (snap.attackKind === 'ink_tide_surge') {
        enteredTideSurge = true;
        break;
      }
    }
    expect(enteredTideSurge).toBe(true);

    boss1.hp = INK_SEA_LORD_MAX_HP - 12_345;
    sim.step(IDLE_INPUT);
    const dirtyA = requireBoss(sim.getSnapshot().boss);
    sim.step(IDLE_INPUT);
    const dirtyB = requireBoss(sim.getSnapshot().boss);

    expect(dirtyA.attackKind).toBe('ink_tide_surge');
    expect(dirtyB.attackKind).toBe('ink_tide_surge');
    expect(dirtyA.zones?.length ?? 0).toBeGreaterThan(0);
    expect(dirtyB.zones?.length ?? 0).toBeGreaterThan(0);
    expect(dirtyB.hp).toBe(INK_SEA_LORD_MAX_HP - 12_345);
    const dirtyInset = dirtyB.inkSeaInset ?? 0;
    expect(dirtyInset).toBeGreaterThan(0);

    sim.reset();
    expect(sim.getSnapshot().boss).toBeNull();
    expect(dirtyA.aimLines).toHaveLength(0);
    expect(dirtyB.aimLines).toHaveLength(0);
    expect(dirtyA.zones ?? []).toHaveLength(0);
    expect(dirtyB.zones ?? []).toHaveLength(0);

    // Run 2: verify both ping-pong slots are clean and non-aliasing on fresh Ink Sea Lord
    sim.spawnBoss('ink_sea_lord');
    const fresh0 = requireBoss(sim.getSnapshot().boss);
    sim.step(IDLE_INPUT);
    const fresh1 = requireBoss(sim.getSnapshot().boss);

    expect(fresh0).not.toBe(fresh1);
    for (const snap of [fresh0, fresh1]) {
      expect(snap.bossId).toBe('ink_sea_lord');
      expect(snap.hp).toBe(INK_SEA_LORD_MAX_HP);
      expect(snap.maxHp).toBe(INK_SEA_LORD_MAX_HP);
      expect(snap.phase).toBe(1);
      expect(snap.phaseTransitionTimer).toBe(0);
      expect(snap.attackKind).toBe('none');
      expect(snap.attackTelegraphProgress).toBe(0);
      expect(snap.exposeTimer).toBe(0);
      expect(snap.aimLines).toHaveLength(0);
      expect(snap.zones ?? []).toHaveLength(0);
      expect(snap.pillars).toBeUndefined();
      expect(snap.pillarSpinDir).toBeUndefined();
      expect(snap.ringSafeMode).toBeUndefined();
      expect(snap.ringSafeBoundaryRadius).toBeUndefined();
    }
    expect(fresh0.inkSeaInset).toBe(0);
    expect(fresh1.inkSeaInset ?? 0).toBeGreaterThan(0);
    expect(fresh1.inkSeaInset ?? Infinity).toBeLessThan(dirtyInset);

    // Also reset mid-abyss_tendril_cross so active aimLines are checked across reset()
    let enteredAimCross = false;
    for (let i = 0; i < 180; i++) {
      sim.step(IDLE_INPUT);
      const snap = requireBoss(sim.getSnapshot().boss);
      if (snap.attackKind === 'abyss_tendril_cross') {
        enteredAimCross = true;
        break;
      }
    }
    expect(enteredAimCross).toBe(true);
    const aimA = requireBoss(sim.getSnapshot().boss);
    sim.step(IDLE_INPUT);
    const aimB = requireBoss(sim.getSnapshot().boss);
    expect(aimA.aimLines.length).toBeGreaterThan(0);
    expect(aimB.aimLines.length).toBeGreaterThan(0);

    sim.reset();
    expect(sim.getSnapshot().boss).toBeNull();
    expect(aimA.aimLines).toHaveLength(0);
    expect(aimB.aimLines).toHaveLength(0);

    // Run 3 -> Run 4: cross-boss reset from thousand_lantern_pavilion (4 pillars) to paper_judge
    sim.spawnBoss('thousand_lantern_pavilion');
    const tlA = requireBoss(sim.getSnapshot().boss);
    sim.step(IDLE_INPUT);
    const tlB = requireBoss(sim.getSnapshot().boss);
    expect(tlA.pillars?.length ?? 0).toBeGreaterThan(0);
    expect(tlB.pillars?.length ?? 0).toBeGreaterThan(0);

    sim.reset();
    expect(sim.getSnapshot().boss).toBeNull();
    expect(tlA.pillars ?? []).toHaveLength(0);
    expect(tlB.pillars ?? []).toHaveLength(0);

    sim.spawnBoss('paper_judge');
    const pj0 = requireBoss(sim.getSnapshot().boss);
    sim.step(IDLE_INPUT);
    const pj1 = requireBoss(sim.getSnapshot().boss);

    expect(pj0).not.toBe(pj1);
    expect(sim.getSnapshot().boss).toBe(pj1);
    for (const snap of [pj0, pj1]) {
      expect(snap.bossId).toBe('paper_judge');
      expect(snap.hp).toBe(snap.maxHp);
      expect(snap.phase).toBe(1);
      expect(snap.phaseTransitionTimer).toBe(0);
      expect(snap.attackKind).toBe('none');
      expect(snap.attackTelegraphProgress).toBe(0);
      expect(snap.aimLines).toHaveLength(0);
      expect(snap.pillars).toBeUndefined();
      expect(snap.zones).toBeUndefined();
      expect(snap.inkSeaInset).toBeUndefined();
      expect(snap.inkSeaTargetInset).toBeUndefined();
      expect(snap.pillarSpinDir).toBeUndefined();
      expect(snap.ringSafeMode).toBeUndefined();
      expect(snap.ringSafeBoundaryRadius).toBeUndefined();
      expect(snap.exposeDamageMult).toBeUndefined();
      expect(snap.isHighLampVariant).toBeUndefined();
    }
  });
});
