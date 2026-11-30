import { describe, expect, it } from 'vitest';
import {
  CombatSim,
  NIGHT1_LANTERN_BONUS_INK_DROPS,
  NIGHT1_LANTERN_BURST_DAMAGE,
  NIGHT1_LANTERN_CAST_RANGE_PX,
  NIGHT1_LANTERN_CHARGE_SEC,
  NIGHT1_LANTERN_DURATION_SEC,
  NIGHT1_LANTERN_RADIUS_PX,
  NIGHT1_LANTERN_SPAWN_TIMES_SEC,
} from '../src/sim/combat';
import { CardEngine } from '../src/sim/cards';
import { HAND_BASE_STATS, SECTS, WICKS_BY_ID } from '../src/data';
import { ReplayPlayer, ReplayRecorder, SeededRng } from '../src/sim/core';
import type { Card, InputFrame } from '../src/sim/contracts';
import {
  computeNightBannerAlpha,
  formatNightBannerCopy,
} from '../src/render/nightBannerCopy';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function stepUntil(sim: CombatSim, maxTicks: number, predicate: () => boolean): boolean {
  for (let i = 0; i < maxTicks; i++) {
    if (predicate()) return true;
    sim.step(IDLE);
  }
  return predicate();
}

function walkToward(sim: CombatSim, targetX: number, targetY: number, maxTicks: number): void {
  for (let i = 0; i < maxTicks; i++) {
    const snap = sim.getSnapshot();
    const dx = targetX - snap.player.x;
    const dy = targetY - snap.player.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 10) {
      sim.step(IDLE);
    } else {
      sim.step({ moveX: dx / dist, moveY: dy / dist, dash: false });
    }
  }
}

describe('Night 1 Dedicated Non-Numeric Mechanic — 初夜引灯 (Guiding Lantern)', () => {
  it('spawns deterministically at 11s & 27s only on Night 1 and remains dormant on Nights 2+', () => {
    expect(NIGHT1_LANTERN_SPAWN_TIMES_SEC).toEqual([11.0, 27.0]);

    const sim = new CombatSim({
      seed: 'n1-lantern-schedule',
      startingStats: { maxHp: 999, hpRegen: 20 },
      startingWeapons: [],
    });

    // Dormant before 11.0s
    for (let t = 0; t < 60 * 10; t++) {
      sim.step(IDLE);
    }
    expect(sim.getSnapshot().night1Lantern).toBeNull();

    // Beacon #1 spawns cleanly at t >= 11.0s inside courtyard safe bounds
    const spawned1 = stepUntil(sim, 120, () => sim.getSnapshot().night1Lantern !== null);
    expect(spawned1).toBe(true);
    const l1 = sim.getSnapshot().night1Lantern!;
    expect(l1.index).toBe(1);
    expect(l1.radius).toBe(NIGHT1_LANTERN_RADIUS_PX);
    expect(l1.maxDuration).toBe(NIGHT1_LANTERN_DURATION_SEC);
    expect(l1.chargeRequired).toBe(NIGHT1_LANTERN_CHARGE_SEC);
    expect(l1.litCount).toBe(0);

    // Ignoring beacon #1 lets it expire peacefully after 12s with zero lantern-expiry damage or shockwave
    let sawExpiryPlayerDamage = false;
    let sawExpiryBurst = false;
    let expired1 = false;
    for (let t = 0; t < 60 * 13; t++) {
      sim.events.drain();
      const wasActive = sim.getSnapshot().night1Lantern !== null;
      const beforeExpireTick = sim.getSnapshot().night1Lantern?.timeRemaining ?? 0;
      sim.step(IDLE);
      if (wasActive && sim.getSnapshot().night1Lantern === null) {
        expired1 = true;
        expect(beforeExpireTick).toBeLessThanOrEqual(0.05);
        const evs = sim.events.drain();
        // Verify no burst shockwave fired on natural timeout
        sawExpiryBurst = sim.getSnapshot().shockwaves.some((sw) => sw.kind === 'guiding_lantern_burst');
        sawExpiryPlayerDamage = evs.some((e) => e.type === 'player_damaged' && !e.dodged && e.amount > 10);
        break;
      }
    }
    expect(expired1).toBe(true);
    expect(sawExpiryBurst).toBe(false);
    expect(sawExpiryPlayerDamage).toBe(false);
    expect(sim.getSnapshot().night1LanternsLit).toBe(0);

    // Beacon #2 spawns at t >= 27.0s
    const spawned2 = stepUntil(sim, 60 * 8, () => sim.getSnapshot().night1Lantern !== null);
    expect(spawned2).toBe(true);
    expect(sim.getSnapshot().night1Lantern!.index).toBe(2);

    // Night 2+ MUST never spawn Night 1 Guiding Lanterns
    const simN2 = new CombatSim({
      seed: 'n2-no-lantern',
      night: 2,
      startingStats: { maxHp: 999, hpRegen: 20 },
      startingWeapons: [],
    });
    for (let t = 0; t < 60 * 30; t++) {
      simN2.step(IDLE);
      expect(simN2.getSnapshot().night1Lantern).toBeNull();
    }
  });

  it('Path A: standing inside the lantern ring charges and ignites it for a burst wave, 6 bonus ink drops, and 1 safe bonus draw', () => {
    const sim = new CombatSim({
      seed: 'n1-lantern-stand-ignite',
      startingStats: { maxHp: 999, hpRegen: 20, moveSpeed: 300 },
      startingWeapons: [],
      openingDrawCount: 4,
    });

    const spawned = stepUntil(sim, 60 * 12, () => sim.getSnapshot().night1Lantern !== null);
    expect(spawned).toBe(true);
    const lantern = sim.getSnapshot().night1Lantern!;

    // Spawn two 32-HP ink spirits right next to the lantern to verify non-numeric clear burst (52 dmg)
    sim.spawnEnemy('ink_spirit', lantern.x + 40, lantern.y, false);
    sim.spawnEnemy('ink_spirit', lantern.x - 40, lantern.y, false);

    // Walk into ring until playerInside becomes true and charge begins climbing (stop before ignition!)
    for (let t = 0; t < 90; t++) {
      const s = sim.getSnapshot();
      const nl = s.night1Lantern;
      if (nl && nl.playerInside && nl.chargeSec >= 0.15) break;
      const dx = lantern.x - s.player.x;
      const dy = lantern.y - s.player.y;
      const d = Math.hypot(dx, dy);
      sim.step(d > 8 ? { moveX: dx / d, moveY: dy / d, dash: false } : IDLE);
    }
    const midSnap = sim.getSnapshot();
    expect(midSnap.night1Lantern).not.toBeNull();
    expect(midSnap.night1Lantern!.playerInside).toBe(true);
    expect(midSnap.night1Lantern!.chargeSec).toBeGreaterThan(0);

    const dropsBefore = midSnap.drops.length;
    const inkBefore = midSnap.inkDrops;
    const handBefore = midSnap.cards.hand.length;
    const killsBefore = midSnap.killsThisNight;
    let sawBurstShockwave = false;

    for (let t = 0; t < 90; t++) {
      sim.step(IDLE);
      const s = sim.getSnapshot();
      if (s.shockwaves.some((sw) => sw.kind === 'guiding_lantern_burst')) {
        sawBurstShockwave = true;
        break;
      }
    }

    const after = sim.getSnapshot();
    expect(sawBurstShockwave).toBe(true);
    expect(after.night1Lantern).toBeNull();
    expect(after.night1LanternsLit).toBe(1);
    expect(NIGHT1_LANTERN_BURST_DAMAGE).toBeGreaterThanOrEqual(45);
    expect(after.killsThisNight).toBeGreaterThanOrEqual(killsBefore + 2);
    // 6 bonus ink drops spawned (either still on floor or already magnetized/collected)
    const gainedInkOrDrops = (after.inkDrops - inkBefore) + (after.drops.length - dropsBefore);
    expect(gainedInkOrDrops).toBeGreaterThanOrEqual(NIGHT1_LANTERN_BONUS_INK_DROPS);
    // Bonus draw granted safely without burning out (<= handLimit)
    expect(after.cards.hand.length).toBeLessThanOrEqual(after.cards.handLimit);
    if (handBefore < after.cards.handLimit) {
      expect(after.cards.hand.length).toBeGreaterThanOrEqual(handBefore + 1);
    }
  });

  it('Path B: casting a real poker hand (pair+) within cast range instantly ignites the lantern, while high_card does not', () => {
    const deck: Card[] = [
      { id: 'c_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'c_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'c_t7', element: 'thunder', rank: 7, seal: 'none' },
      { id: 'c_s4', element: 'shadow', rank: 4, seal: 'none' },
      { id: 'c_e9', element: 'ember', rank: 9, seal: 'none' },
      { id: 'c_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'c_t3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'c_s8', element: 'shadow', rank: 8, seal: 'none' },
    ];
    const engine = new CardEngine({
      deck,
      rng: new SeededRng('n1-lantern-cast-deck'),
      walkerId: 'lantern_bearer',
      openingDrawCount: 4,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });

    const sim = new CombatSim({
      seed: 'n1-lantern-cast-ignite',
      startingStats: { maxHp: 999, hpRegen: 20, moveSpeed: 320, drawSpeed: 0.01 },
      startingWeapons: [],
      cardEngine: engine,
      openingDrawCount: 4,
    });

    const spawned = stepUntil(sim, 60 * 12, () => sim.getSnapshot().night1Lantern !== null);
    expect(spawned).toBe(true);
    const lantern = sim.getSnapshot().night1Lantern!;

    // Walk to edge just outside the ring (> 104px, <= 185px cast range) so stand-charge stays 0
    const dx0 = sim.getSnapshot().player.x - lantern.x;
    const dy0 = sim.getSnapshot().player.y - lantern.y;
    const len0 = Math.max(1, Math.hypot(dx0, dy0));
    const edgeX = lantern.x + (dx0 / len0) * (NIGHT1_LANTERN_RADIUS_PX + 35);
    const edgeY = lantern.y + (dy0 / len0) * (NIGHT1_LANTERN_RADIUS_PX + 35);
    walkToward(sim, edgeX, edgeY, 120);

    const beforeCast = sim.getSnapshot();
    const distToLantern = Math.hypot(beforeCast.player.x - lantern.x, beforeCast.player.y - lantern.y);
    expect(distToLantern).toBeGreaterThan(NIGHT1_LANTERN_RADIUS_PX);
    expect(distToLantern).toBeLessThanOrEqual(NIGHT1_LANTERN_CAST_RANGE_PX);

    // 1) Casting a single high_card MUST NOT instant-ignite the lantern
    const handNow = beforeCast.cards.hand;
    const singletonIdx = handNow.findIndex((c) => c.rank !== 7);
    expect(singletonIdx).toBeGreaterThanOrEqual(0);
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [singletonIdx] });
    expect(sim.getSnapshot().night1Lantern).not.toBeNull();
    expect(sim.getSnapshot().night1LanternsLit).toBe(0);

    // Wait out brief cast cooldown, then cast Pair of 7s -> MUST instantly ignite!
    stepUntil(sim, 60, () => sim.getSnapshot().cards.castCooldownRemaining <= 0);
    const pairHand = sim.getSnapshot().cards.hand;
    const pairIndices: number[] = [];
    for (let i = 0; i < pairHand.length; i++) {
      if (pairHand[i].rank === 7) pairIndices.push(i);
    }
    expect(pairIndices.length).toBeGreaterThanOrEqual(2);
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: pairIndices.slice(0, 2) });

    const afterPair = sim.getSnapshot();
    expect(afterPair.night1Lantern).toBeNull();
    expect(afterPair.night1LanternsLit).toBe(1);
    expect(afterPair.shockwaves.some((sw) => sw.kind === 'guiding_lantern_burst')).toBe(true);
  });

  it('maintains bit-identical Replay determinism, stateHash sensitivity, and clean reset/next-night teardown', () => {
    const seed = 'n1-lantern-replay-det';
    const recorder = new ReplayRecorder(seed, 'lantern_bearer', {
      startingStats: { maxHp: 999, hpRegen: 20 },
    });
    const liveSim = new CombatSim({
      seed,
      walkerId: 'lantern_bearer',
      startingStats: { maxHp: 999, hpRegen: 20 },
    });

    // Run 15 seconds (past beacon #1 spawn + charge movement) using 1-based ReplayRecorder tick convention
    for (let step = 1; step <= 60 * 15; step++) {
      const snap = liveSim.getSnapshot();
      let frame: InputFrame = IDLE;
      if (snap.night1Lantern) {
        const dx = snap.night1Lantern.x - snap.player.x;
        const dy = snap.night1Lantern.y - snap.player.y;
        const d = Math.hypot(dx, dy);
        if (d > 8) frame = { moveX: dx / d, moveY: dy / d, dash: false };
      }
      recorder.record(step, frame);
      liveSim.step(frame);
    }
    const liveHash = liveSim.getStateHash();
    expect(liveSim.getSnapshot().night1LanternsLit).toBe(1);

    // Replay from scratch must match bit-identically
    const player = new ReplayPlayer(recorder.snapshot());
    const replaySim = new CombatSim({
      seed,
      walkerId: 'lantern_bearer',
      startingStats: { maxHp: 999, hpRegen: 20 },
    });
    for (let tick = 1; tick <= player.getTotalTicks(); tick++) {
      replaySim.step(player.getInputForTick(tick));
    }
    expect(replaySim.getStateHash()).toBe(liveHash);
    expect(replaySim.getSnapshot().night1LanternsLit).toBe(1);

    // reset() restores Night 1 fresh state cleanly
    replaySim.reset();
    expect(replaySim.getSnapshot().night1Lantern).toBeNull();
    expect(replaySim.getSnapshot().night1LanternsLit).toBe(0);

    // startNextNight() clears Night 1 lantern state cleanly
    liveSim.startNextNight();
    expect(liveSim.getSnapshot().night).toBe(2);
    expect(liveSim.getSnapshot().night1Lantern).toBeNull();
    expect(liveSim.getSnapshot().night1LanternsLit).toBe(0);
  });

  it('formats distinct Chinese ceremonial Night-Start banners for Night 1, Boss nights (N7/N14/N20), and normal nights with smooth alpha envelope', () => {
    const n1 = formatNightBannerCopy(1);
    expect(n1.isNight1).toBe(true);
    expect(n1.isBoss).toBe(false);
    expect(n1.title).toContain('初夜');
    expect(n1.subtitle).toContain('引灯');

    const n2 = formatNightBannerCopy(2);
    expect(n2.isNight1).toBe(false);
    expect(n2.isBoss).toBe(false);
    expect(n2.title).toContain('第二夜');

    for (const [bossNight, expectedName] of [
      [7, '纸面判官'],
      [14, '千灯阁'],
      [20, '墨海之主'],
    ] as const) {
      const b = formatNightBannerCopy(bossNight);
      expect(b.isBoss).toBe(true);
      expect(b.title).toContain(expectedName);
    }

    // All 20 nights return crisp non-empty Chinese copy with zero English tokens
    for (let n = 1; n <= 20; n++) {
      const c = formatNightBannerCopy(n);
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.subtitle.length).toBeGreaterThan(0);
      expect(/[a-zA-Z]/.test(c.title)).toBe(false);
      expect(/[a-zA-Z]/.test(c.subtitle)).toBe(false);
    }

    // Alpha envelope: 0 at negative/expired, smoothly ramps in, holds 1 at midpoint, fades out cleanly
    expect(computeNightBannerAlpha(-0.1)).toBe(0);
    expect(computeNightBannerAlpha(0)).toBe(0);
    expect(computeNightBannerAlpha(0.14)).toBeGreaterThan(0.3);
    expect(computeNightBannerAlpha(0.14)).toBeLessThan(0.7);
    expect(computeNightBannerAlpha(1.0)).toBe(1);
    expect(computeNightBannerAlpha(2.1)).toBeGreaterThan(0.2);
    expect(computeNightBannerAlpha(2.1)).toBeLessThan(0.7);
    expect(computeNightBannerAlpha(2.4)).toBe(0);
    expect(computeNightBannerAlpha(5.0)).toBe(0);
  });

  it('includes player body overlap in Path A stand-inside detection and reuses a zero-allocation night1Lantern snapshot object', () => {
    const sim = new CombatSim({
      seed: 'night1-lantern-audit-edge',
      walkerId: 'lantern_bearer',
      startingStats: { maxHp: 999, hpRegen: 20 },
    });

    // Step to Night 1 beacon #1 spawn at 11.0s (tick 660)
    for (let i = 0; i < 60 * 11 + 2; i++) {
      sim.step(IDLE);
    }
    const snapA = sim.getSnapshot();
    const snapB = sim.getSnapshot();
    expect(snapA.night1Lantern).not.toBeNull();
    // Zero-allocation snapshot cache: consecutive getSnapshot() calls share cached night1Lantern reference
    expect(snapB.night1Lantern).toBe(snapA.night1Lantern);

    const lx = snapA.night1Lantern!.x;
    const ly = snapA.night1Lantern!.y;
    // Place player visually stepping onto the golden rim (dist = 109px > 104px, <= 104 + 14*0.6 = 112.4px)
    const mutablePlayer = (sim as unknown as { player: { x: number; y: number } }).player;
    mutablePlayer.x = lx + 109;
    mutablePlayer.y = ly;
    sim.step(IDLE);
    expect(sim.getSnapshot().night1Lantern?.playerInside).toBe(true);
    expect(sim.getSnapshot().night1Lantern?.chargeSec).toBeGreaterThan(0);

    // Clearly outside rim (dist = 122px > 112.4px) counts as outside and decays charge
    const chargeBefore = sim.getSnapshot().night1Lantern!.chargeSec;
    mutablePlayer.x = lx + 122;
    sim.step(IDLE);
    expect(sim.getSnapshot().night1Lantern?.playerInside).toBe(false);
    expect(sim.getSnapshot().night1Lantern!.chargeSec).toBeLessThan(chargeBefore);
  });
});
