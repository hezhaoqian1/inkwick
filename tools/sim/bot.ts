import {
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  type Card,
  type CardEnginePort,
  type HandType,
  type InputFrame,
} from '../../src/sim/contracts';
import { evaluateHand } from '../../src/sim/cards';
import type { CombatSim, CombatSnapshot } from '../../src/sim/combat';

export type BotPolicyName = 'kite' | 'aggressive' | 'cautious';

export const BOT_POLICY_NAMES: readonly BotPolicyName[] = [
  'kite',
  'aggressive',
  'cautious',
] as const;

export interface BotPolicy {
  readonly name: BotPolicyName;
  readonly description: string;
  /** Optional hook called at the start of each run to clear lightweight steering memory. */
  reset?(): void;
  /** Compute a deterministic InputFrame from current CombatSim state. */
  decide(sim: CombatSim): InputFrame;
}

/**
 * Forward-compatible duck-typed interface so bots automatically begin casting optimal
 * poker hands as soon as M1.1 attaches a CardEnginePort to CombatSim.
 */
interface CardAwareSim {
  readonly cardEngine?: CardEnginePort;
  getCardEngine?: () => CardEnginePort | undefined;
}

const HAND_RANK_INDEX: Readonly<Record<HandType, number>> = Object.fromEntries(
  HAND_TYPES_ASCENDING.map((h, i) => [h, i]),
) as Record<HandType, number>;

interface LocalScan {
  nearestEnemyDist: number;
  nearestEnemyDx: number;
  nearestEnemyDy: number;
  threatX: number;
  threatY: number;
  enemyCentroidX: number;
  enemyCentroidY: number;
  enemyCount: number;
  nearestDropDist: number;
  nearestDropDx: number;
  nearestDropDy: number;
  wallX: number;
  wallY: number;
}

function createEmptyScan(): LocalScan {
  return {
    nearestEnemyDist: Infinity,
    nearestEnemyDx: 0,
    nearestEnemyDy: 0,
    threatX: 0,
    threatY: 0,
    enemyCentroidX: 0,
    enemyCentroidY: 0,
    enemyCount: 0,
    nearestDropDist: Infinity,
    nearestDropDx: 0,
    nearestDropDy: 0,
    wallX: 0,
    wallY: 0,
  };
}

/**
 * Single-pass zero-allocation spatial scan of enemies, drops, and courtyard walls.
 */
function scanArena(
  snap: CombatSnapshot,
  threatRadius: number,
  wallMargin: number,
  out: LocalScan,
): LocalScan {
  const p = snap.player;
  const px = p.x;
  const py = p.y;
  const enemies = snap.enemies;
  const drops = snap.drops;

  let nearestEnemyDistSq = Infinity;
  let nearestEnemyDx = 0;
  let nearestEnemyDy = 0;
  let threatX = 0;
  let threatY = 0;
  let sumEx = 0;
  let sumEy = 0;
  let aliveCount = 0;
  const threatRadiusSq = threatRadius * threatRadius;

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.hp <= 0) continue;
    aliveCount += 1;
    sumEx += e.x;
    sumEy += e.y;

    const dx = e.x - px;
    const dy = e.y - py;
    const dSq = dx * dx + dy * dy;

    if (dSq < nearestEnemyDistSq) {
      nearestEnemyDistSq = dSq;
      nearestEnemyDx = dx;
      nearestEnemyDy = dy;
    }

    if (dSq < threatRadiusSq) {
      const dist = Math.sqrt(dSq);
      const safeDist = Math.max(12, dist);
      // Repulsion away from enemy, scaled smoothly by proximity
      const falloff = 1 - safeDist / threatRadius;
      const weight = (falloff * falloff) / safeDist;
      threatX -= (dx / safeDist) * weight * 180;
      threatY -= (dy / safeDist) * weight * 180;
    }
  }

  let nearestDropDistSq = Infinity;
  let nearestDropDx = 0;
  let nearestDropDy = 0;
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    const dx = d.x - px;
    const dy = d.y - py;
    const dSq = dx * dx + dy * dy;
    if (dSq < nearestDropDistSq) {
      nearestDropDistSq = dSq;
      nearestDropDx = dx;
      nearestDropDy = dy;
    }
  }

  // Smooth inward push when approaching courtyard boundaries
  const minX = snap.arena.wallInset + p.radius;
  const maxX = snap.arena.width - snap.arena.wallInset - p.radius;
  const minY = snap.arena.wallInset + p.radius;
  const maxY = snap.arena.height - snap.arena.wallInset - p.radius;

  let wallX = 0;
  let wallY = 0;
  const dLeft = px - minX;
  const dRight = maxX - px;
  const dTop = py - minY;
  const dBottom = maxY - py;

  if (dLeft < wallMargin) {
    const f = 1 - Math.max(0, dLeft) / wallMargin;
    wallX += f * f * 2.4;
  }
  if (dRight < wallMargin) {
    const f = 1 - Math.max(0, dRight) / wallMargin;
    wallX -= f * f * 2.4;
  }
  if (dTop < wallMargin) {
    const f = 1 - Math.max(0, dTop) / wallMargin;
    wallY += f * f * 2.4;
  }
  if (dBottom < wallMargin) {
    const f = 1 - Math.max(0, dBottom) / wallMargin;
    wallY -= f * f * 2.4;
  }

  out.nearestEnemyDist = nearestEnemyDistSq < Infinity ? Math.sqrt(nearestEnemyDistSq) : Infinity;
  out.nearestEnemyDx = nearestEnemyDx;
  out.nearestEnemyDy = nearestEnemyDy;
  out.threatX = threatX;
  out.threatY = threatY;
  out.enemyCentroidX = aliveCount > 0 ? sumEx / aliveCount : snap.arena.width * 0.5;
  out.enemyCentroidY = aliveCount > 0 ? sumEy / aliveCount : snap.arena.height * 0.5;
  out.enemyCount = aliveCount;
  out.nearestDropDist = nearestDropDistSq < Infinity ? Math.sqrt(nearestDropDistSq) : Infinity;
  out.nearestDropDx = nearestDropDx;
  out.nearestDropDy = nearestDropDy;
  out.wallX = wallX;
  out.wallY = wallY;
  return out;
}

function normalizePair(x: number, y: number): { moveX: number; moveY: number } {
  const len = Math.hypot(x, y);
  if (len <= 1e-6) {
    return { moveX: 0, moveY: 0 };
  }
  return { moveX: x / len, moveY: y / len };
}

function getOptionalCardEngine(sim: CombatSim): CardEnginePort | undefined {
  const aware = sim as unknown as CardAwareSim;
  if (typeof aware.getCardEngine === 'function') {
    return aware.getCardEngine();
  }
  return aware.cardEngine;
}

/**
 * Deterministic greedy-optimal hand selector ready for M1.1 spell casting.
 * Evaluates candidate hands up to MAX_CAST_CARDS (5), scoring ONLY `evalRes.scoringCards`
 * so bots never pad Pairs/Trips/Quads with dead-weight high cards, and casts once the
 * best hand meets `minHandType` or the hand reaches `handLimit` (preventing burnout).
 */
export function selectOptimalCastIndices(
  hand: readonly Card[],
  handLimit: number,
  minHandType: HandType,
  urgentCast: boolean,
): number[] | undefined {
  const n = hand.length;
  if (n === 0) return undefined;

  const minRank = HAND_RANK_INDEX[minHandType];
  let bestScore = -Infinity;
  let bestTier = -1;
  let bestIndices: number[] | undefined;

  // Inspect 1..min(5, n) combinations; for n <= 8 max subsets is C(8,5)+...+C(8,1) = 218
  const maxPick = Math.min(MAX_CAST_CARDS, n);
  const chosen: number[] = [];
  const cardsBuf: Card[] = [];

  const dfs = (start: number, targetSize: number): void => {
    if (chosen.length === targetSize) {
      cardsBuf.length = targetSize;
      for (let i = 0; i < targetSize; i++) {
        cardsBuf[i] = hand[chosen[i]];
      }
      const evalRes = evaluateHand(cardsBuf);
      const tier = HAND_RANK_INDEX[evalRes.handType];
      // Sum rank strictly over scoring cards so non-scoring kickers are never stuffed into casts
      let scoringRankSum = 0;
      const scoring = evalRes.scoringCards;
      for (let i = 0; i < scoring.length; i++) {
        scoringRankSum += scoring[i].rank;
      }
      const wasted = targetSize - scoring.length;
      const score =
        tier * 10_000 +
        (evalRes.fusionType ? 500 : 0) +
        scoringRankSum * 10 -
        wasted * 25;
      if (score > bestScore) {
        bestScore = score;
        bestTier = tier;
        bestIndices = chosen.slice();
      }
      return;
    }

    const remainingNeeded = targetSize - chosen.length;
    for (let i = start; i <= n - remainingNeeded; i++) {
      chosen.push(i);
      dfs(i + 1, targetSize);
      chosen.pop();
    }
  };

  // Prioritize larger hands first (5 down to 1)
  for (let size = maxPick; size >= 1; size--) {
    dfs(0, size);
  }

  if (!bestIndices) return undefined;
  const nearBurnout = n >= handLimit;
  if (bestTier >= minRank || nearBurnout || urgentCast) {
    return bestIndices;
  }
  return undefined;
}

interface CastDecisionCache {
  key: string;
  indices: number[] | undefined;
}

function createCastCache(): CastDecisionCache {
  return { key: '', indices: undefined };
}

function resetCastCache(cache: CastDecisionCache): void {
  cache.key = '';
  cache.indices = undefined;
}

function buildCastCacheKey(
  hand: readonly Card[],
  handLimit: number,
  minHandType: HandType,
  urgentCast: boolean,
): string {
  let key = `${handLimit}:${minHandType}:${urgentCast ? 1 : 0}`;
  for (let i = 0; i < hand.length; i++) {
    key += `,${hand[i].id}`;
  }
  return key;
}

function maybeCastSpell(
  sim: CombatSim,
  snap: CombatSnapshot,
  minHandType: HandType,
  urgentCast: boolean,
  cache: CastDecisionCache,
): number[] | undefined {
  const engine = getOptionalCardEngine(sim);
  if (!engine) return undefined;
  if (snap.enemies.length === 0 || engine.getCastCooldownRemaining() > 0) {
    return undefined;
  }
  const hand = engine.getHand();
  if (hand.length === 0) {
    return undefined;
  }
  const handLimit = snap.player.stats.handLimit;
  const key = buildCastCacheKey(hand, handLimit, minHandType, urgentCast);
  if (cache.key === key) {
    return cache.indices;
  }
  const indices = selectOptimalCastIndices(hand, handLimit, minHandType, urgentCast);
  cache.key = key;
  cache.indices = indices;
  return indices;
}

/**
 * `kite`: orbits smoothly away from local enemy threat vector, keeps enemies near weapon
 * rim while avoiding corners, and dashes defensively when nearest enemy < 90px.
 */
export class KiteBotPolicy implements BotPolicy {
  readonly name = 'kite' as const;
  readonly description =
    'Orbits away from local enemy threat vector, dashes defensively when nearest enemy < 90px.';

  private readonly scan = createEmptyScan();
  private readonly castCache = createCastCache();
  private orbitSign: 1 | -1 = 1;

  reset(): void {
    this.orbitSign = 1;
    resetCastCache(this.castCache);
  }

  decide(sim: CombatSim): InputFrame {
    const snap = sim.getSnapshot();
    const s = scanArena(snap, 260, 170, this.scan);
    const p = snap.player;

    let sx = s.wallX * 1.6;
    let sy = s.wallY * 1.6;

    const threatMag = Math.hypot(s.threatX, s.threatY);
    if (threatMag > 1e-4) {
      const tx = s.threatX / threatMag;
      const ty = s.threatY / threatMag;

      // Flip orbit direction if the tangential vector pushes directly into a wall
      const tangX = -ty * this.orbitSign;
      const tangY = tx * this.orbitSign;
      if (tangX * s.wallX + tangY * s.wallY < -0.65) {
        this.orbitSign = this.orbitSign === 1 ? -1 : 1;
      }

      const ox = -ty * this.orbitSign;
      const oy = tx * this.orbitSign;
      // Repulse + tangent orbit so the bot circles packs cleanly at weapon rim
      sx += tx * 1.45 + ox * 1.1;
      sy += ty * 1.45 + oy * 1.1;
    } else if (s.nearestEnemyDist < Infinity && s.nearestEnemyDist > 155) {
      // Drift back toward engagement range when arena is locally clear
      sx += (s.nearestEnemyDx / s.nearestEnemyDist) * 0.7;
      sy += (s.nearestEnemyDy / s.nearestEnemyDist) * 0.7;
    } else {
      // Gentle center-orbit patrol before first wave arrives
      const cx = snap.arena.width * 0.5 - p.x;
      const cy = snap.arena.height * 0.5 - p.y;
      const cDist = Math.hypot(cx, cy);
      if (cDist > 180) {
        sx += (cx / cDist) * 0.6;
        sy += (cy / cDist) * 0.6;
      }
    }

    // Collect safe nearby ink drops when not immediately pressured
    if (s.nearestDropDist < 240 && s.nearestEnemyDist > 120) {
      const invD = 1 / Math.max(1, s.nearestDropDist);
      sx += s.nearestDropDx * invD * 0.85;
      sy += s.nearestDropDy * invD * 0.85;
    }

    const dir = normalizePair(sx, sy);
    const dash =
      s.nearestEnemyDist < 90 &&
      p.dashCharges > 0 &&
      p.dashActiveTimer <= 0;

    const castIndices = maybeCastSpell(
      sim,
      snap,
      'pair',
      s.nearestEnemyDist < 100,
      this.castCache,
    );
    return castIndices
      ? { moveX: dir.moveX, moveY: dir.moveY, dash, castIndices }
      : { moveX: dir.moveX, moveY: dir.moveY, dash };
  }
}

/**
 * `aggressive`: maintains sweet-spot weapon reach (~105px) to maximize kills & ink pickup,
 * and dashes aggressively on cooldown to sweep drops and reposition through packs.
 */
export class AggressiveBotPolicy implements BotPolicy {
  readonly name = 'aggressive' as const;
  readonly description =
    'Holds ~105px weapon reach to maximize kills & ink pickup; dashes aggressively on cooldown to sweep drops.';

  private readonly scan = createEmptyScan();
  private readonly castCache = createCastCache();

  reset(): void {
    resetCastCache(this.castCache);
  }

  decide(sim: CombatSim): InputFrame {
    const snap = sim.getSnapshot();
    const s = scanArena(snap, 165, 95, this.scan);
    const p = snap.player;

    let sx = s.wallX * 1.1;
    let sy = s.wallY * 1.1;

    if (s.nearestEnemyDist < Infinity) {
      const invE = 1 / Math.max(1, s.nearestEnemyDist);
      const ex = s.nearestEnemyDx * invE;
      const ey = s.nearestEnemyDy * invE;
      // Tangential flank keeps enemies swept into brush_edge's 120° cone
      const fx = -ey;
      const fy = ex;

      if (s.nearestEnemyDist > 112) {
        // Close distance to ~105px weapon sweet spot
        sx += ex * 1.55 + fx * 0.35;
        sy += ey * 1.55 + fy * 0.35;
      } else if (s.nearestEnemyDist < 88) {
        // Slight step-back + strafe so we stay at ~105px instead of face-tanking
        sx += -ex * 1.15 + fx * 0.95;
        sy += -ey * 1.15 + fy * 0.95;
      } else {
        // Hold sweet spot (~105px) while strafing
        sx += fx * 1.2 + ex * 0.15;
        sy += fy * 1.2 + ey * 0.15;
      }
    }

    // Mild short-range anti-clump push when surrounded
    const threatMag = Math.hypot(s.threatX, s.threatY);
    if (threatMag > 1e-4 && s.nearestEnemyDist < 85) {
      sx += (s.threatX / threatMag) * 0.85;
      sy += (s.threatY / threatMag) * 0.85;
    }

    // High priority on ink drops to maximize economy
    const hasSweepDrop = s.nearestDropDist < 360;
    if (hasSweepDrop) {
      const invD = 1 / Math.max(1, s.nearestDropDist);
      const dropWeight = s.nearestEnemyDist < 65 ? 0.65 : 1.45;
      sx += s.nearestDropDx * invD * dropWeight;
      sy += s.nearestDropDy * invD * dropWeight;
    }

    const dir = normalizePair(sx, sy);
    const canDash = p.dashCharges > 0 && p.dashActiveTimer <= 0;
    const dash =
      canDash &&
      ((hasSweepDrop && s.nearestDropDist > 45) ||
        s.nearestEnemyDist < 72 ||
        (s.nearestEnemyDist < Infinity &&
          s.nearestEnemyDist > 130 &&
          p.dashCharges === p.maxDashCharges));

    const castIndices = maybeCastSpell(
      sim,
      snap,
      'high_card',
      s.enemyCount >= 5,
      this.castCache,
    );
    return castIndices
      ? { moveX: dir.moveX, moveY: dir.moveY, dash, castIndices }
      : { moveX: dir.moveX, moveY: dir.moveY, dash };
  }
}

/**
 * `cautious`: maximizes survival distance from enemies across the courtyard and saves dash
 * charges strictly for close danger (< 65px).
 */
export class CautiousBotPolicy implements BotPolicy {
  readonly name = 'cautious' as const;
  readonly description =
    'Maximizes survival distance from enemies and reserves dash charges strictly for close danger (< 65px).';

  private readonly scan = createEmptyScan();
  private readonly castCache = createCastCache();
  private orbitSign: 1 | -1 = 1;

  reset(): void {
    this.orbitSign = 1;
    resetCastCache(this.castCache);
  }

  decide(sim: CombatSim): InputFrame {
    const snap = sim.getSnapshot();
    const s = scanArena(snap, 380, 220, this.scan);
    const p = snap.player;

    let sx = s.wallX * 2.2;
    let sy = s.wallY * 2.2;

    const threatMag = Math.hypot(s.threatX, s.threatY);
    if (threatMag > 1e-4) {
      const tx = s.threatX / threatMag;
      const ty = s.threatY / threatMag;

      const tangX = -ty * this.orbitSign;
      const tangY = tx * this.orbitSign;
      if (tangX * s.wallX + tangY * s.wallY < -0.5) {
        this.orbitSign = this.orbitSign === 1 ? -1 : 1;
      }

      // Strong flee away from nearby threats + gentle wall-safe curve
      sx += tx * 2.1 + -ty * this.orbitSign * 0.75;
      sy += ty * 2.1 + tx * this.orbitSign * 0.75;
    }

    // Drift toward the open quadrant opposite enemy centroid
    if (s.enemyCount > 0) {
      const awayCx = p.x - s.enemyCentroidX;
      const awayCy = p.y - s.enemyCentroidY;
      const awayLen = Math.hypot(awayCx, awayCy);
      if (awayLen > 1e-4) {
        sx += (awayCx / awayLen) * 0.75;
        sy += (awayCy / awayLen) * 0.75;
      }
    }

    // Only collect ink drops when completely safe
    if (s.nearestDropDist < 220 && s.nearestEnemyDist > 230) {
      const invD = 1 / Math.max(1, s.nearestDropDist);
      sx += s.nearestDropDx * invD * 0.7;
      sy += s.nearestDropDy * invD * 0.7;
    }

    const dir = normalizePair(sx, sy);
    const dash =
      s.nearestEnemyDist < 65 &&
      p.dashCharges > 0 &&
      p.dashActiveTimer <= 0;

    const castIndices = maybeCastSpell(
      sim,
      snap,
      'three_of_a_kind',
      s.nearestEnemyDist < 95,
      this.castCache,
    );
    return castIndices
      ? { moveX: dir.moveX, moveY: dir.moveY, dash, castIndices }
      : { moveX: dir.moveX, moveY: dir.moveY, dash };
  }
}

export function createBotPolicy(name: BotPolicyName): BotPolicy {
  switch (name) {
    case 'kite':
      return new KiteBotPolicy();
    case 'aggressive':
      return new AggressiveBotPolicy();
    case 'cautious':
      return new CautiousBotPolicy();
  }
}
