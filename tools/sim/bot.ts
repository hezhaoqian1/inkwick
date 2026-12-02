import {
  CARD_PACKS_BY_ID,
  DUAL_SECT_SHOP_CONFIG,
  MANUAL_PACKS_BY_ID,
  SHOP_ITEMS_BY_ID,
  WICKS_BY_ID,
  type CardPackDefinition,
  type ManualPackDefinition,
  type ShopItemDefinition,
} from '../../src/data';
import {
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  type Card,
  type CardEnginePort,
  type ElementType,
  type HandType,
  type InputFrame,
  type Rng,
  type WeaponId,
} from '../../src/sim/contracts';
import {
  collectHandEvalOptions,
  countTwinWicks,
  evaluateHand,
  type ActiveWaxSeal,
  type HandEvalOptions,
  type WickDefinition,
} from '../../src/sim/cards';
import type { CombatSim, CombatSnapshot } from '../../src/sim/combat';
import {
  MAX_DECK_SIZE,
  MAX_SAME_ELEMENT_RANK_COPIES,
  buyApplyWaxSeal,
  buyDyeCardElement,
  buyIncinerateCard,
  buyShelfItem,
  canLeaveShop,
  countOwnedItem,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  rerollShop,
  skipCardPack,
  skipManualPack,
  type CardPackShelfItem,
  type ManualShelfItem,
  type ShopConfig,
  type ShopPlayerSnapshot,
  type ShopShelfItem,
} from '../../src/sim/shop';

export type BotPolicyName = 'kite' | 'aggressive' | 'cautious' | 'impatient' | 'patient';

export const BOT_POLICY_NAMES: readonly BotPolicyName[] = [
  'kite',
  'aggressive',
  'cautious',
  'impatient',
  'patient',
] as const;

export interface BotPolicy {
  readonly name: BotPolicyName;
  readonly description: string;
  /** Optional hook called at the start of each run to clear lightweight steering memory. */
  reset?(): void;
  /** Compute a deterministic InputFrame from current CombatSim state. */
  decide(sim: CombatSim): InputFrame;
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
  /** Lateral evasion vector perpendicular to incoming enemy projectile trajectories */
  bulletDodgeX: number;
  bulletDodgeY: number;
  /** True when an enemy projectile is projected to hit player within 0.25s */
  imminentBulletHit: boolean;
}

const BULLET_EVADE_HORIZON_SEC = 0.85;
const BULLET_DASH_HORIZON_SEC = 0.25;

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
    bulletDodgeX: 0,
    bulletDodgeY: 0,
    imminentBulletHit: false,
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

  // Smooth steering repulsion around solid arena pillars (zero cost on obstacle-free maps)
  const obstacles = snap.arena.obstacles;
  if (obstacles && obstacles.length > 0) {
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i]!;
      const clearDist = obs.radius + p.radius + 52;
      const dx = px - obs.x;
      const dy = py - obs.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < clearDist * clearDist) {
        const d = Math.sqrt(Math.max(1e-4, dSq));
        const f = 1 - d / clearDist;
        wallX += (dx / d) * f * f * 2.6;
        wallY += (dy / d) * f * f * 2.6;
      }
    }
  }

  // Single-pass enemy projectile lateral evasion & 0.25s imminent-impact detection
  let bulletDodgeX = 0;
  let bulletDodgeY = 0;
  let imminentBulletHit = false;
  const projectiles = snap.projectiles;
  const centerX = snap.arena.width * 0.5;
  const centerY = snap.arena.height * 0.5;

  for (let i = 0; i < projectiles.length; i++) {
    const proj = projectiles[i];
    if (proj.owner !== 'enemy') continue;
    const vx = proj.vx;
    const vy = proj.vy;
    const vSq = vx * vx + vy * vy;
    if (vSq <= 1e-4) continue;

    const rx = px - proj.x;
    const ry = py - proj.y;
    const tClosest = (rx * vx + ry * vy) / vSq;
    if (tClosest < -0.02 || tClosest > BULLET_EVADE_HORIZON_SEC) continue;

    const tClamped = tClosest < 0 ? 0 : tClosest;
    const perpX = rx - vx * tClamped;
    const perpY = ry - vy * tClamped;
    const perpDist = Math.hypot(perpX, perpY);
    const hitRadius = p.radius + proj.radius + 4;
    const evadeBand = hitRadius + 32;
    if (perpDist >= evadeBand) continue;

    // Lateral unit normal perpendicular to projectile velocity
    const vLen = Math.sqrt(vSq);
    let nx = -vy / vLen;
    let ny = vx / vLen;
    const sideDot =
      perpDist > 1e-3
        ? perpX * nx + perpY * ny
        : (centerX - px) * nx + (centerY - py) * ny;
    if (sideDot < 0) {
      nx = -nx;
      ny = -ny;
    }

    const timeUrgency = 1 - tClamped / BULLET_EVADE_HORIZON_SEC;
    const distUrgency = 1 - perpDist / evadeBand;
    const weight = (0.4 + 1.6 * timeUrgency) * distUrgency;
    bulletDodgeX += nx * weight;
    bulletDodgeY += ny * weight;

    if (tClamped <= BULLET_DASH_HORIZON_SEC && perpDist <= hitRadius) {
      imminentBulletHit = true;
    }
  }

  out.nearestEnemyDist = nearestEnemyDistSq < Infinity ? Math.sqrt(nearestEnemyDistSq) : Infinity;
  out.nearestEnemyDx = nearestEnemyDx;
  out.nearestEnemyDy = nearestEnemyDy;
  out.threatX = threatX;
  out.threatY = threatY;
  out.enemyCentroidX = aliveCount > 0 ? sumEx / aliveCount : centerX;
  out.enemyCentroidY = aliveCount > 0 ? sumEy / aliveCount : centerY;
  out.enemyCount = aliveCount;
  out.nearestDropDist = nearestDropDistSq < Infinity ? Math.sqrt(nearestDropDistSq) : Infinity;
  out.nearestDropDx = nearestDropDx;
  out.nearestDropDy = nearestDropDy;
  out.wallX = wallX;
  out.wallY = wallY;
  out.bulletDodgeX = bulletDodgeX;
  out.bulletDodgeY = bulletDodgeY;
  out.imminentBulletHit = imminentBulletHit;
  return out;
}

function normalizePair(x: number, y: number): { moveX: number; moveY: number } {
  const len = Math.hypot(x, y);
  if (len <= 1e-6) {
    return { moveX: 0, moveY: 0 };
  }
  return { moveX: x / len, moveY: y / len };
}

function getOptionalCardEngine(sim: CombatSim): CardEnginePort {
  return sim.getCardEngine();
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
  evalOpts?: HandEvalOptions,
): number[] | undefined {
  const n = hand.length;
  if (n === 0) return undefined;

  const minRank = HAND_RANK_INDEX[minHandType];
  let bestScore = -Infinity;
  let bestTier = -1;
  let bestHasFusion = false;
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
      const evalRes = evaluateHand(cardsBuf, evalOpts);
      const tier = HAND_RANK_INDEX[evalRes.handType];
      // Sum rank strictly over scoring cards so non-scoring kickers are never stuffed into casts
      // (while allCardsScore / 泼墨全收 naturally scores companion cards with wasted = 0)
      let scoringRankSum = 0;
      const scoring = evalRes.scoringCards;
      for (let i = 0; i < scoring.length; i++) {
        scoringRankSum += scoring[i].rank;
      }
      const wasted = targetSize - scoring.length;
      const hasFusion = evalRes.fusionType !== null;
      const score =
        tier * 10_000 +
        (hasFusion ? 500 : 0) +
        scoringRankSum * 10 -
        wasted * 25;
      if (score > bestScore) {
        bestScore = score;
        bestTier = tier;
        bestHasFusion = hasFusion;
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
  // Rule-wick fusion unlock (e.g. 双引 1+1 pair fusion or 泼墨全收 2+2 fusion)
  // elevates a fusion-triggering cast to meet two_pair-level thresholds (zero effect without rule wicks).
  const meetsFusionThreshold = bestHasFusion && minRank <= HAND_RANK_INDEX.two_pair;
  if (bestTier >= minRank || meetsFusionThreshold || nearBurnout || urgentCast) {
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

function serializeEvalOptsKey(evalOpts?: HandEvalOptions): string {
  if (!evalOpts) return '';
  const sm = evalOpts.straightMinCards;
  const fm = evalOpts.flushMinCards;
  const sg = evalOpts.straightMaxGap;
  const ac = evalOpts.allCardsScore ? 1 : 0;
  const pf = evalOpts.allowPairFusion ? 1 : 0;
  if (sm === undefined && fm === undefined && sg === undefined && ac === 0 && pf === 0) {
    return '';
  }
  return `|${sm ?? 5}:${fm ?? 5}:${sg ?? 0}:${ac}:${pf}`;
}

function buildCastCacheKey(
  hand: readonly Card[],
  handLimit: number,
  minHandType: HandType,
  urgentCast: boolean,
  evalOpts?: HandEvalOptions,
): string {
  let key = `${handLimit}:${minHandType}:${urgentCast ? 1 : 0}${serializeEvalOptsKey(evalOpts)}`;
  for (let i = 0; i < hand.length; i++) {
    key += `,${hand[i].id}`;
  }
  return key;
}

/**
 * Choose up to `cycleCount` (default 4) low-synergy singletons to flush in ONE single
 * `high_card` cast when a full hand has no poker hand yet — avoiding the 1-card singleton
 * lock loop while preserving dominant-element flush & connected-rank straight candidates.
 * Gives index 0 (oldest card, next to burn out) a strong discard priority.
 */
function selectSingletonCycleIndices(hand: readonly Card[], cycleCount = 4): number[] {
  const n = hand.length;
  const pick = Math.min(MAX_CAST_CARDS, Math.min(cycleCount, n));
  if (pick <= 0) return [];

  const elemCounts: Record<Card['element'], number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  for (let i = 0; i < n; i++) {
    elemCounts[hand[i].element] += 1;
  }

  // Score each card's "keep value" (flush potential + straight neighbor adjacency; oldest index 0 discounted)
  const keepScores = hand.map((card, index) => {
    let neighborScore = 0;
    for (let j = 0; j < n; j++) {
      if (j === index) continue;
      const diff = Math.abs(hand[j].rank - card.rank);
      if (diff === 1) neighborScore += 3;
      else if (diff === 2) neighborScore += 1;
    }
    const flushScore = elemCounts[card.element] * 4;
    const sealBonus = card.seal !== 'none' ? 10 : 0;
    const burnoutDiscount = index === 0 ? -6 : index === 1 ? -2 : 0;
    return {
      index,
      keep: flushScore + neighborScore + sealBonus + burnoutDiscount,
      rank: card.rank,
    };
  });

  // Sort ascending by keep value so we cycle out the weakest-synergy / oldest cards
  keepScores.sort((a, b) => a.keep - b.keep || a.rank - b.rank || a.index - b.index);
  return keepScores
    .slice(0, pick)
    .map((x) => x.index)
    .sort((a, b) => a - b);
}

/**
 * When `hand.length >= handLimit - 1` (near burnout), opportunistically cycle oldest low-rank
 * non-scoring dead cards alongside the selected cast (zero penalty on flushing index 0),
 * or flush 4 dead singletons when forced into a full-hand `high_card` cast.
 */
function applyNearBurnoutCompanionCycle(
  hand: readonly Card[],
  chosen: number[],
  handLimit: number,
  evalOpts?: HandEvalOptions,
): number[] {
  const n = hand.length;
  if (n < handLimit - 1 || chosen.length === 0 || chosen.length >= MAX_CAST_CARDS) {
    return chosen;
  }

  const baseCards = chosen.map((idx) => hand[idx]);
  const baseEval = evaluateHand(baseCards, evalOpts);

  // Full-hand high_card escape: flush 4 low-synergy singletons in 1 cast instead of 1-card lock
  // (under allCardsScore / 泼墨全收, keep selectOptimalCastIndices's full-scoring hand intact)
  if (baseEval.handType === 'high_card') {
    if (evalOpts?.allCardsScore) {
      return chosen;
    }
    return n >= handLimit ? selectSingletonCycleIndices(hand, 4) : chosen;
  }

  // Real poker hand near burnout: attach oldest low-rank unsealed singleton(s) from front of hand
  const selectedSet = new Set<number>(chosen);
  const rankCounts = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (selectedSet.has(i)) continue;
    const r = hand[i].rank;
    rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1);
  }

  const result = chosen.slice();
  const maxExtras = Math.min(2, MAX_CAST_CARDS - result.length);
  let added = 0;
  const frontScan = Math.min(3, n);

  for (let idx = 0; idx < frontScan && added < maxExtras; idx++) {
    if (selectedSet.has(idx)) continue;
    const card = hand[idx];
    // Prefer flushing oldest index 0 (up to rank 7) or low-rank front cards (<= 5), never discarding sealed cards or remaining pairs
    const maxRankAllowed = idx === 0 ? 7 : 5;
    if (card.seal !== 'none' || card.rank > maxRankAllowed) continue;
    if ((rankCounts.get(card.rank) ?? 0) > 1) continue;

    const trialCards = [...result.map((i) => hand[i]), card];
    const trialEval = evaluateHand(trialCards, evalOpts);
    if (
      trialEval.handType === baseEval.handType &&
      trialEval.primaryElement === baseEval.primaryElement &&
      trialEval.fusionType === baseEval.fusionType
    ) {
      result.push(idx);
      selectedSet.add(idx);
      added += 1;
    }
  }

  if (added === 0) return chosen;
  return result.sort((a, b) => a - b);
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
  const handLimit = snap.cards.handLimit;
  const evalOpts = collectHandEvalOptions(snap.wicks, WICKS_BY_ID);
  const key = buildCastCacheKey(hand, handLimit, minHandType, urgentCast, evalOpts);
  if (cache.key === key) {
    return cache.indices;
  }
  const baseIndices = selectOptimalCastIndices(hand, handLimit, minHandType, urgentCast, evalOpts);
  const indices = baseIndices
    ? applyNearBurnoutCompanionCycle(hand, baseIndices, handLimit, evalOpts)
    : undefined;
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

    // Lateral sidestep away from incoming enemy projectiles
    sx += s.bulletDodgeX * 2.4;
    sy += s.bulletDodgeY * 2.4;

    const dir = normalizePair(sx, sy);
    const dash =
      (s.nearestEnemyDist < 90 || s.imminentBulletHit) &&
      p.dashCharges > 0 &&
      p.dashActiveTimer <= 0;

    const castIndices = maybeCastSpell(
      sim,
      snap,
      'pair',
      isGenuineCrisis(snap, s),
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

    sx += s.bulletDodgeX * 1.9;
    sy += s.bulletDodgeY * 1.9;

    const dir = normalizePair(sx, sy);
    const canDash = p.dashCharges > 0 && p.dashActiveTimer <= 0;
    const dash =
      canDash &&
      (s.imminentBulletHit ||
        (hasSweepDrop && s.nearestDropDist > 45) ||
        s.nearestEnemyDist < 72 ||
        (s.nearestEnemyDist < Infinity &&
          s.nearestEnemyDist > 130 &&
          p.dashCharges === p.maxDashCharges));

    const castIndices = maybeCastSpell(
      sim,
      snap,
      'pair',
      isGenuineCrisis(snap, s),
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

    // Strong lateral sidestep away from incoming enemy projectiles
    sx += s.bulletDodgeX * 2.8;
    sy += s.bulletDodgeY * 2.8;

    const dir = normalizePair(sx, sy);
    const dash =
      (s.nearestEnemyDist < 65 || s.imminentBulletHit) &&
      p.dashCharges > 0 &&
      p.dashActiveTimer <= 0;

    const castIndices = maybeCastSpell(
      sim,
      snap,
      'two_pair',
      isGenuineCrisis(snap, s),
      this.castCache,
    );
    return castIndices
      ? { moveX: dir.moveX, moveY: dir.moveY, dash, castIndices }
      : { moveX: dir.moveX, moveY: dir.moveY, dash };
  }
}

/**
 * Shared genuine-crisis check: enemies inside close danger (< 55px) with 0 dash charges
 * AND either low HP (<= 55%) or imminent contact overlap (< 40px).
 */
function isGenuineCrisis(snap: CombatSnapshot, s: LocalScan): boolean {
  const p = snap.player;
  return (
    s.nearestEnemyDist < 55 &&
    p.dashCharges === 0 &&
    (p.hp <= p.maxHp * 0.55 || s.nearestEnemyDist < 40)
  );
}

/**
 * Shared balanced kiting steering used identically by `impatient` and `patient` policies
 * so head-to-head A/B runs isolate card-casting discipline cleanly.
 */
function computeBalancedKiteSteering(
  snap: CombatSnapshot,
  s: LocalScan,
  orbitSign: 1 | -1,
): { moveX: number; moveY: number; dash: boolean; nextOrbitSign: 1 | -1 } {
  const p = snap.player;
  let nextOrbitSign = orbitSign;
  let sx = s.wallX * 1.65;
  let sy = s.wallY * 1.65;

  const threatMag = Math.hypot(s.threatX, s.threatY);
  if (threatMag > 1e-4) {
    const tx = s.threatX / threatMag;
    const ty = s.threatY / threatMag;

    const tangX = -ty * nextOrbitSign;
    const tangY = tx * nextOrbitSign;
    if (tangX * s.wallX + tangY * s.wallY < -0.65) {
      nextOrbitSign = nextOrbitSign === 1 ? -1 : 1;
    }

    const ox = -ty * nextOrbitSign;
    const oy = tx * nextOrbitSign;
    sx += tx * 1.45 + ox * 1.1;
    sy += ty * 1.45 + oy * 1.1;
  } else if (s.nearestEnemyDist < Infinity && s.nearestEnemyDist > 150) {
    sx += (s.nearestEnemyDx / s.nearestEnemyDist) * 0.72;
    sy += (s.nearestEnemyDy / s.nearestEnemyDist) * 0.72;
  } else {
    const cx = snap.arena.width * 0.5 - p.x;
    const cy = snap.arena.height * 0.5 - p.y;
    const cDist = Math.hypot(cx, cy);
    if (cDist > 180) {
      sx += (cx / cDist) * 0.6;
      sy += (cy / cDist) * 0.6;
    }
  }

  if (s.nearestDropDist < 250 && s.nearestEnemyDist > 115) {
    const invD = 1 / Math.max(1, s.nearestDropDist);
    sx += s.nearestDropDx * invD * 0.9;
    sy += s.nearestDropDy * invD * 0.9;
  }

  // Lateral sidestep perpendicular to incoming enemy projectiles (e.g. paper_kite / night_watchman / bosses)
  sx += s.bulletDodgeX * 2.5;
  sy += s.bulletDodgeY * 2.5;

  const dir = normalizePair(sx, sy);
  const dash =
    (s.nearestEnemyDist < 85 || s.imminentBulletHit) &&
    p.dashCharges > 0 &&
    p.dashActiveTimer <= 0;
  return { moveX: dir.moveX, moveY: dir.moveY, dash, nextOrbitSign };
}

/**
 * `impatient` (急躁型): casts immediately whenever cards are available on cooldown
 * (plays best available subset without waiting for pairs; shares identical steering/dash
 * with `patient` for controlled A/B balance comparison).
 */
export class ImpatientBotPolicy implements BotPolicy {
  readonly name = 'impatient' as const;
  readonly description =
    'Impatient caster: immediately casts best available subset on cooldown without waiting for poker hands.';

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
    const steer = computeBalancedKiteSteering(snap, s, this.orbitSign);
    this.orbitSign = steer.nextOrbitSign;

    const castIndices = maybeCastSpell(sim, snap, 'high_card', true, this.castCache);
    return castIndices
      ? { moveX: steer.moveX, moveY: steer.moveY, dash: steer.dash, castIndices }
      : { moveX: steer.moveX, moveY: steer.moveY, dash: steer.dash };
  }
}

/**
 * `patient` (耐心型): human-like poker strategy sharing identical steering/dash with `impatient`.
 * - Waits for real poker hands (`two_pair+` immediately; `pair` once 6+ cards or pressured < 95px).
 * - Near burnout (`handLimit - 1`), cycles oldest low-rank dead singletons alongside poker casts,
 *   or flushes 4 mismatched singletons at 8/8 instead of spamming 1-card high cards.
 * - Only falls back to single High Card on genuine crisis (< 55px, 0 dashes, low HP or < 40px).
 */
export class PatientBotPolicy implements BotPolicy {
  readonly name = 'patient' as const;
  readonly description =
    'Patient poker-focused kiter: waits for Pair+/Two-Pair+ hands and cycles dead singletons cleanly at 7-8/8.';

  private readonly scan = createEmptyScan();
  private readonly castCache = createCastCache();
  private orbitSign: 1 | -1 = 1;

  reset(): void {
    this.orbitSign = 1;
    resetCastCache(this.castCache);
  }

  private decidePokerCast(sim: CombatSim, snap: CombatSnapshot, s: LocalScan): number[] | undefined {
    const engine = getOptionalCardEngine(sim);
    if (snap.enemies.length === 0 || engine.getCastCooldownRemaining() > 0) {
      return undefined;
    }
    const hand = engine.getHand();
    const n = hand.length;
    if (n === 0) return undefined;

    const handLimit = snap.cards.handLimit;
    const evalOpts = collectHandEvalOptions(snap.wicks, WICKS_BY_ID);
    const crisis = isGenuineCrisis(snap, s);
    const nearPressure = s.nearestEnemyDist < 95;
    const formationReady =
      snap.player.walkerId === 'formation_master' &&
      (snap.formationNodes?.length ?? 0) >= 3 &&
      (snap.formationEnemyCount ?? 0) >= 2;
    const modeFlag =
      (formationReady ? 8 : 0) |
      (nearPressure ? 4 : 0) |
      (crisis ? 2 : 0) |
      (n >= handLimit ? 1 : 0);

    let key = `pt:${handLimit}:${modeFlag}${serializeEvalOptsKey(evalOpts)}`;
    for (let i = 0; i < n; i++) {
      key += `,${hand[i].id}`;
    }
    if (this.castCache.key === key) {
      return this.castCache.indices;
    }

    let chosen: number[] | undefined;

    // 1) Immediate cast for strong poker hands (two_pair, trips, straight, flush, full_house+, or rule-wick fusion)
    const strong = selectOptimalCastIndices(hand, handLimit + 99, 'two_pair', false, evalOpts);
    if (strong) {
      chosen = applyNearBurnoutCompanionCycle(hand, strong, handLimit, evalOpts);
    } else {
      // 2) Cast Pair once hand has 6+ cards, pressured < 95px, or Formation Master has a loaded 3-node 三才墨阵
      const pair = selectOptimalCastIndices(hand, handLimit + 99, 'pair', false, evalOpts);
      if (pair && (n >= 6 || nearPressure || crisis || formationReady)) {
        chosen = applyNearBurnoutCompanionCycle(hand, pair, handLimit, evalOpts);
      } else if (n >= handLimit) {
        // 3) Full 8/8 hand with no Pair+: cycle 4 mismatched singletons (or full-scoring 5-card hand under allCardsScore)
        chosen = evalOpts.allCardsScore
          ? selectOptimalCastIndices(hand, handLimit, 'high_card', true, evalOpts)
          : selectSingletonCycleIndices(hand, 4);
      } else if (n >= handLimit - 1 && crisis) {
        // 4) 7/8 hand under genuine crisis: cycle 4 mismatched singletons cleanly (or full-scoring under allCardsScore)
        chosen = evalOpts.allCardsScore
          ? selectOptimalCastIndices(hand, handLimit, 'high_card', true, evalOpts)
          : selectSingletonCycleIndices(hand, 4);
      } else if (crisis) {
        // 5) Genuine crisis (< 55px, 0 dashes, low HP or < 40px): fire strongest cast
        chosen = selectOptimalCastIndices(hand, handLimit, 'high_card', true, evalOpts);
      }
    }

    this.castCache.key = key;
    this.castCache.indices = chosen;
    return chosen;
  }

  decide(sim: CombatSim): InputFrame {
    const snap = sim.getSnapshot();
    const s = scanArena(snap, 260, 170, this.scan);
    const steer = computeBalancedKiteSteering(snap, s, this.orbitSign);
    this.orbitSign = steer.nextOrbitSign;

    const castIndices = this.decidePokerCast(sim, snap, s);
    return castIndices
      ? { moveX: steer.moveX, moveY: steer.moveY, dash: steer.dash, castIndices }
      : { moveX: steer.moveX, moveY: steer.moveY, dash: steer.dash };
  }
}

export const PokerKiteBotPolicy = PatientBotPolicy;

export function createBotPolicy(name: BotPolicyName): BotPolicy {
  switch (name) {
    case 'kite':
      return new KiteBotPolicy();
    case 'aggressive':
      return new AggressiveBotPolicy();
    case 'cautious':
      return new CautiousBotPolicy();
    case 'impatient':
      return new ImpatientBotPolicy();
    case 'patient':
      return new PatientBotPolicy();
  }
}

export interface ShopPassResult {
  readonly player: ShopPlayerSnapshot;
  readonly inkSpent: number;
  readonly wicksAcquired: number;
  readonly wicksPurchasedIds: readonly string[];
  readonly weaponsBought: number;
  readonly weaponMerges: number;
  readonly weaponsPurchasedIds: readonly WeaponId[];
  readonly itemsBought: number;
  readonly itemsPurchasedIds: readonly string[];
  readonly cardPacksBought: number;
  readonly cardPacksPurchasedIds: readonly string[];
  readonly manualsBought: number;
  readonly manualPacksPurchasedIds: readonly string[];
  readonly manualLevelsGained: number;
  readonly cardsAdded: number;
  readonly deckServicesUsed: number;
  readonly rerolls: number;
}

const RARITY_SCORE: Readonly<Record<string, number>> = {
  common: 0,
  uncommon: 12,
  rare: 26,
  legendary: 45,
};

const ITEM_RARITY_SCORE: Readonly<Record<string, number>> = {
  common: 0,
  uncommon: 10,
  rare: 18,
  legendary: 26,
};
const MAX_STAT_ITEM_SCORE = 86;

const CARD_PACK_RARITY_SCORE: Readonly<Record<string, number>> = {
  common: 0,
  uncommon: 8,
  rare: 22,
  legendary: 30,
};
const MAX_CARD_PACK_SCORE = 84;

const MANUAL_PACK_RARITY_SCORE: Readonly<Record<string, number>> = {
  common: 0,
  uncommon: 6,
  rare: 12,
  legendary: 18,
};
const MAX_MANUAL_PACK_SCORE = 86;

const FREQUENT_MANUALS: ReadonlySet<HandType> = new Set<HandType>([
  'pair',
  'two_pair',
  'three_of_a_kind',
  'straight',
  'flush',
]);

const PATIENT_MANUAL_PRIORITY: Readonly<Record<HandType, number>> = {
  high_card: 18,
  pair: 92,
  two_pair: 90,
  three_of_a_kind: 82,
  straight: 86,
  flush: 88,
  full_house: 76,
  four_of_a_kind: 64,
  straight_flush: 70,
  five_of_a_kind: 45,
};

const IMPATIENT_MANUAL_PRIORITY: Readonly<Record<HandType, number>> = {
  high_card: 100,
  pair: 85,
  two_pair: 58,
  three_of_a_kind: 50,
  straight: 46,
  flush: 54,
  full_house: 40,
  four_of_a_kind: 32,
  straight_flush: 36,
  five_of_a_kind: 20,
};

function scoreManualChoiceForBot(
  handType: HandType,
  player: ShopPlayerSnapshot,
  policyName: BotPolicyName,
  evalOpts?: HandEvalOptions,
): number {
  const base =
    policyName === 'impatient'
      ? IMPATIENT_MANUAL_PRIORITY[handType]
      : PATIENT_MANUAL_PRIORITY[handType];
  const curLevel = player.manualLevels[handType] ?? 1;
  const levelSynergy = Math.min(20, Math.max(0, curLevel - 1) * 4);
  let ruleWickBonus = 0;
  if (evalOpts) {
    if (
      (evalOpts.straightMinCards !== undefined || evalOpts.straightMaxGap !== undefined) &&
      (handType === 'straight' || handType === 'straight_flush')
    ) {
      ruleWickBonus += 10;
    }
    if (
      evalOpts.flushMinCards !== undefined &&
      (handType === 'flush' || handType === 'straight_flush')
    ) {
      ruleWickBonus += 10;
    }
    if (evalOpts.allCardsScore && handType === 'high_card') {
      ruleWickBonus += 12;
    }
  }
  return base + levelSynergy + ruleWickBonus;
}

function scoreManualPackForBot(
  item: ManualShelfItem,
  player: ShopPlayerSnapshot,
  policyName: BotPolicyName,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  manualPackCatalogMap?: ReadonlyMap<string, ManualPackDefinition>,
): number {
  const def =
    (item.packId
      ? manualPackCatalogMap?.get(item.packId) ?? MANUAL_PACKS_BY_ID[item.packId]
      : undefined) ??
    manualPackCatalogMap?.get(item.id) ??
    MANUAL_PACKS_BY_ID[item.id];
  const isScrollPack = (item.offerCount ?? def?.offerCount ?? 1) > 1;
  let score = isScrollPack || FREQUENT_MANUALS.has(item.handType) ? 60 : 34;

  const rarity = item.rarity ?? def?.rarity ?? 'common';
  const pickCount = Math.max(1, item.pickCount ?? def?.pickCount ?? 1);
  const levelsPerPick = Math.max(1, item.levelsPerPick ?? def?.levelsPerPick ?? 1);
  const packKind = item.packKind ?? def?.kind ?? 'standard';
  const totalLevels = pickCount * levelsPerPick;
  const isHighHandOnly = def?.highHandOnly === true || packKind === 'high_hand';

  score += MANUAL_PACK_RARITY_SCORE[rarity] ?? 0;
  if (totalLevels > 1) {
    score += (totalLevels - 1) * (policyName === 'impatient' ? 4 : 6);
  }
  if (isHighHandOnly && policyName === 'impatient') {
    score -= 14;
  }

  if (
    def?.affinitySects &&
    def.affinitySects.length > 0 &&
    player.wicks.length > 0 &&
    policyName !== 'impatient'
  ) {
    const matchesSect = player.wicks.some((w) => {
      const sec = resolveWickSecondarySect(w, wickLookup);
      return (
        def.affinitySects!.includes(w.sect) ||
        (sec !== undefined && def.affinitySects!.includes(sec))
      );
    });
    if (matchesSect) {
      score += 3;
    }
  }

  if (policyName === 'cautious') {
    score += 8;
  }

  return Math.min(MAX_MANUAL_PACK_SCORE, Math.max(24, score));
}

function scoreStatItemForBot(
  itemId: string,
  rarity: string,
  shelfMaxOwned: number | undefined,
  player: ShopPlayerSnapshot,
  policyName: BotPolicyName,
  itemCatalogMap?: ReadonlyMap<string, ShopItemDefinition>,
): number {
  const def = itemCatalogMap?.get(itemId) ?? SHOP_ITEMS_BY_ID[itemId];
  const effectiveMaxOwned = shelfMaxOwned ?? def?.maxOwned;
  if (effectiveMaxOwned !== undefined && countOwnedItem(player, itemId) >= effectiveMaxOwned) {
    return -1;
  }

  let score = 50 + (ITEM_RARITY_SCORE[rarity] ?? 0);
  if (!def) return Math.min(MAX_STAT_ITEM_SCORE, Math.max(12, score));

  const mod = def.statModifiers;
  const isCardFocused = policyName === 'patient' || policyName === 'kite';
  const isAggressive = policyName === 'aggressive' || policyName === 'impatient';
  const lowHp = player.stats.maxHp < 130;

  if (mod.handLimit) {
    score += mod.handLimit * (isCardFocused ? 14 : 7);
  }
  if (mod.drawSpeed) {
    score += mod.drawSpeed * (isCardFocused ? 34 : 20);
  }
  if (mod.damagePct) {
    score += mod.damagePct * (isAggressive ? 42 : 30);
  }
  if (mod.attackSpeed) {
    score += mod.attackSpeed * (isAggressive ? 34 : 24);
  }
  if (mod.critChance) {
    score += mod.critChance * (isAggressive ? 40 : 28);
  }
  if (mod.maxHp) {
    const hpWeight = lowHp || policyName === 'cautious' ? 0.36 : 0.2;
    score += mod.maxHp * hpWeight;
    if (mod.maxHp < 0 && player.stats.maxHp <= 85) {
      score += mod.maxHp * 0.45;
    }
  }
  if (mod.maxHpPct) {
    const hpPctWeight = lowHp || policyName === 'cautious' ? 40 : 24;
    score += mod.maxHpPct * hpPctWeight;
    if (mod.maxHpPct < 0 && player.stats.maxHp <= 85) {
      score += mod.maxHpPct * 40;
    }
  }
  if (mod.armor) {
    score += mod.armor * (lowHp || policyName === 'cautious' ? 2.4 : 1.4);
  }
  if (mod.hpRegen) {
    score += mod.hpRegen * (lowHp || policyName === 'cautious' ? 1.8 : 1.0);
  }
  if (mod.dodge) {
    score += mod.dodge * (policyName === 'kite' || policyName === 'cautious' ? 35 : 22);
  }
  if (mod.moveSpeed) {
    score += mod.moveSpeed * (policyName === 'kite' ? 0.16 : 0.09);
  }
  if (mod.moveSpeedPct) {
    score += mod.moveSpeedPct * (policyName === 'kite' ? 36 : 20);
  }
  if (mod.range) {
    score += mod.range * 16;
  }
  if (mod.luck) {
    score += mod.luck * 0.35;
  }
  if (mod.pickupRange) {
    score += mod.pickupRange * 0.08;
  }
  if (mod.pickupRangePct) {
    score += mod.pickupRangePct * 10;
  }

  return Math.min(MAX_STAT_ITEM_SCORE, Math.max(12, score));
}

function buildBotWickLookup(config?: ShopConfig): Readonly<Record<string, WickDefinition>> {
  if (!config?.wickCatalog || config.wickCatalog.length === 0) {
    return WICKS_BY_ID;
  }
  const merged: Record<string, WickDefinition> = { ...WICKS_BY_ID };
  for (let i = 0; i < config.wickCatalog.length; i++) {
    const def = config.wickCatalog[i];
    merged[def.id] = def;
  }
  return merged;
}

function resolveWickSecondarySect(
  wick: ShopPlayerSnapshot['wicks'][number],
  wickLookup: Readonly<Record<string, WickDefinition>>,
): ShopPlayerSnapshot['wicks'][number]['secondarySect'] {
  const sec = wick.secondarySect ?? wickLookup[wick.id]?.secondarySect;
  if (!sec || sec === wick.sect || sec === 'misc') {
    return undefined;
  }
  return sec;
}

function getDominantNonMiscElement(
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
): ElementType | null {
  const counts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  for (let i = 0; i < player.wicks.length; i++) {
    const w = player.wicks[i];
    if (w.sect !== 'misc') counts[w.sect] += 1;
    const sec = resolveWickSecondarySect(w, wickLookup);
    if (sec && sec !== 'misc') counts[sec] += 1;
  }
  let best: ElementType | null = null;
  let bestCount = 0;
  for (const el of ['ember', 'frost', 'thunder', 'shadow'] as const) {
    if (counts[el] > bestCount) {
      bestCount = counts[el];
      best = el;
    }
  }
  return bestCount >= 2 ? best : null;
}

export function scorePackCardChoiceForBot(
  card: Card,
  player: ShopPlayerSnapshot,
  dominantEl: ElementType | null,
  policyName: BotPolicyName,
): number {
  let sameSignatureCount = 0;
  let sameRankCount = 0;
  for (let i = 0; i < player.deck.length; i++) {
    const existing = player.deck[i];
    if (existing.rank === card.rank) {
      sameRankCount += 1;
      if (existing.element === card.element) {
        sameSignatureCount += 1;
      }
    }
  }
  if (sameSignatureCount >= MAX_SAME_ELEMENT_RANK_COPIES) {
    return -1;
  }

  let score = card.rank;
  if (card.seal !== 'none') {
    score += card.seal === 'cinnabar' || card.seal === 'gold_wax' ? 11 : 9;
  }
  if (dominantEl !== null && card.element === dominantEl) {
    score += policyName === 'impatient' ? 4 : 7;
  }
  if (policyName !== 'impatient' && sameRankCount >= 3) {
    score += 2;
  }
  return score;
}

function scoreCardPackForBot(
  item: CardPackShelfItem,
  player: ShopPlayerSnapshot,
  policyName: BotPolicyName,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  cardPackCatalogMap?: ReadonlyMap<string, CardPackDefinition>,
): number {
  const remainingDeckRoom = MAX_DECK_SIZE - player.deck.length;
  if (remainingDeckRoom <= 0) {
    return -1;
  }

  const def =
    (item.packId
      ? cardPackCatalogMap?.get(item.packId) ?? CARD_PACKS_BY_ID[item.packId]
      : undefined) ??
    cardPackCatalogMap?.get(item.id) ??
    CARD_PACKS_BY_ID[item.id];
  const rarity = item.rarity ?? def?.rarity ?? 'common';
  const guaranteedSeal = item.guaranteedSeal ?? def?.guaranteedSeal ?? false;
  const pickCount = item.pickCount ?? def?.pickCount ?? 1;
  const packKind = item.packKind ?? def?.kind ?? 'standard';
  const effectivePicks = Math.min(pickCount, remainingDeckRoom);

  // Guard against deck bloat for unsealed 1-pick packs; sealed rare/legendary packs remain eligible up to MAX_DECK_SIZE
  if (!guaranteedSeal && effectivePicks <= 1 && player.deck.length >= 46) {
    return -1;
  }

  const isCardFocused =
    policyName === 'patient' || policyName === 'kite' || policyName === 'cautious';
  let score = 38 + (CARD_PACK_RARITY_SCORE[rarity] ?? 0);

  if (guaranteedSeal) {
    score += isCardFocused ? 10 : 6;
  }
  if (effectivePicks > 1) {
    score += (effectivePicks - 1) * 8;
  } else if (pickCount > 1 && remainingDeckRoom === 1) {
    // 51/52 auto-close: still valuable for guaranteed seal, slightly discounted vs full 2-pick value
    score -= 4;
  }

  const dominantEl = getDominantNonMiscElement(player, wickLookup);
  if (def?.affinitySects && def.affinitySects.length > 0 && player.wicks.length > 0) {
    const matchesSect = player.wicks.some((w) => {
      const sec = resolveWickSecondarySect(w, wickLookup);
      return (
        def.affinitySects!.includes(w.sect) ||
        (sec !== undefined && def.affinitySects!.includes(sec))
      );
    });
    if (matchesSect && isCardFocused) {
      score += 5;
    }
  } else if (packKind === 'element_focused' && dominantEl && isCardFocused) {
    score += 5;
  }

  if (packKind !== 'standard' && policyName === 'impatient') {
    score -= 6;
  }
  if (player.deck.length >= 44) {
    score -= guaranteedSeal ? 4 : 8;
  }

  return Math.min(MAX_CARD_PACK_SCORE, Math.max(16, score));
}

function scoreShelfItemForBot(
  item: ShopShelfItem,
  player: ShopPlayerSnapshot,
  policyName: BotPolicyName,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  itemCatalogMap?: ReadonlyMap<string, ShopItemDefinition>,
  cardPackCatalogMap?: ReadonlyMap<string, CardPackDefinition>,
  manualPackCatalogMap?: ReadonlyMap<string, ManualPackDefinition>,
): number {
  if (item.sold || item.price > player.inkDrops) {
    return -1;
  }

  switch (item.category) {
    case 'wick': {
      if (player.wicks.length >= player.maxWickSlots) return -1;
      if (player.wicks.some((w) => w.id === item.wickId)) return -1;
      if (
        item.isTwin &&
        countTwinWicks(player.wicks, wickLookup) >=
          DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks
      ) {
        return -1;
      }
      let score = 72 + (RARITY_SCORE[item.rarity] ?? 0);
      const wickDef = wickLookup[item.wickId];
      if (wickDef?.exclusiveWalkerIds?.includes(player.walkerId)) {
        score += 22;
      }
      // Synergy bonus if matching an already-equipped sect (primary or twin secondary)
      if (
        item.sect !== 'misc' &&
        player.wicks.some(
          (w) => w.sect === item.sect || resolveWickSecondarySect(w, wickLookup) === item.sect,
        )
      ) {
        score += 18;
      }
      if (
        item.secondarySect &&
        item.secondarySect !== 'misc' &&
        item.secondarySect !== item.sect &&
        player.wicks.some(
          (w) =>
            w.sect === item.secondarySect ||
            resolveWickSecondarySect(w, wickLookup) === item.secondarySect,
        )
      ) {
        score += 14;
      }
      return score;
    }
    case 'weapon': {
      // Simulate full cascade merge (e.g. T1+T1+T2 -> T3, T1+T1+T2+T3 -> T4) matching ShopEngine
      let resultingTier: number = item.tier;
      let mergeSteps = 0;
      while (resultingTier < 4) {
        let hasMatch = false;
        for (let i = 0; i < player.weapons.length; i++) {
          const w = player.weapons[i];
          if (w.id === item.weaponId && w.tier === resultingTier) {
            hasMatch = true;
            break;
          }
        }
        if (!hasMatch) break;
        resultingTier += 1;
        mergeSteps += 1;
      }
      if (mergeSteps > 0) {
        const tierBonus = (resultingTier - 2) * 6;
        const cascadeBonus = (mergeSteps - 1) * 4;
        return (policyName === 'aggressive' ? 96 : 90) + tierBonus + cascadeBonus;
      }
      if (player.weapons.length >= player.maxWeaponSlots) return -1;
      // Actively fill weapon slots across all 8 weapon kinds (no single-weapon bias),
      // encouraging diverse loadouts early and merge candidates once 3+ distinct kinds are equipped.
      const distinctKinds = new Set(player.weapons.map((w) => w.id));
      const ownsKind = distinctKinds.has(item.weaponId);
      const base =
        player.weapons.length < 4
          ? policyName === 'aggressive'
            ? 78
            : 74
          : policyName === 'aggressive'
            ? 72
            : 68;
      const diversityBonus = !ownsKind && distinctKinds.size < 4 ? 6 : ownsKind ? 4 : 0;
      const tierBonus = (item.tier - 1) * 5;
      return base + diversityBonus + tierBonus;
    }
    case 'manual': {
      return scoreManualPackForBot(
        item,
        player,
        policyName,
        wickLookup,
        manualPackCatalogMap,
      );
    }
    case 'item': {
      return scoreStatItemForBot(
        item.itemId,
        item.rarity,
        item.maxOwned,
        player,
        policyName,
        itemCatalogMap,
      );
    }
    case 'card_pack': {
      return scoreCardPackForBot(
        item,
        player,
        policyName,
        wickLookup,
        cardPackCatalogMap,
      );
    }
  }
}

/**
 * Deterministic greedy shopping pass between cleared nights using the real `ShopEngine`.
 * Draws from the full Night Market pool by default (`wickPoolMode: 'full'`), respects twin-wick caps,
 * scores stat items & specialized card packs by build synergy, and exercises late-night deck services with surplus ink.
 */
export function runGreedyNightShop(
  night: number,
  initialPlayer: ShopPlayerSnapshot,
  policyName: BotPolicyName,
  rng: Rng,
  config: ShopConfig = { wickPoolMode: 'full' },
): ShopPassResult {
  const effectiveConfig: ShopConfig =
    config.wickPoolMode === undefined ? { ...config, wickPoolMode: 'full' } : config;
  const wickLookup = buildBotWickLookup(effectiveConfig);
  const itemCatalogMap = effectiveConfig.itemCatalog
    ? new Map(effectiveConfig.itemCatalog.map((d) => [d.id, d] as const))
    : undefined;
  const cardPackCatalogMap = effectiveConfig.cardPackCatalog
    ? new Map(effectiveConfig.cardPackCatalog.map((d) => [d.id, d] as const))
    : undefined;
  const manualPackCatalogMap = effectiveConfig.manualPackCatalog
    ? new Map(effectiveConfig.manualPackCatalog.map((d) => [d.id, d] as const))
    : undefined;

  let state = openNightShop(night, initialPlayer, [], rng, effectiveConfig);
  let player = initialPlayer;

  let inkSpent = 0;
  let wicksAcquired = 0;
  const wicksPurchasedIds: string[] = [];
  let weaponsBought = 0;
  let weaponMerges = 0;
  const weaponsPurchasedIds: WeaponId[] = [];
  let itemsBought = 0;
  const itemsPurchasedIds: string[] = [];
  let cardPacksBought = 0;
  const cardPacksPurchasedIds: string[] = [];
  let manualsBought = 0;
  const manualPacksPurchasedIds: string[] = [];
  let manualLevelsGained = 0;
  let cardsAdded = 0;
  let deckServicesUsed = 0;
  let rerolls = 0;

  // Keep 25 ink reserve for +1 interest on low-priority items (unless buying high-impact wicks/merges)
  const interestReserve = policyName === 'aggressive' ? 0 : 25;
  const maxRerolls = policyName === 'aggressive' ? 2 : 1;

  for (let pass = 0; pass <= maxRerolls; pass++) {
    const failedSlots = new Set<number>();
    let boughtInPass = true;
    while (boughtInPass) {
      boughtInPass = false;
      let bestSlot = -1;
      let bestScore = -1;

      for (let i = 0; i < state.slots.length; i++) {
        if (failedSlots.has(i)) continue;
        const slot = state.slots[i];
        const score = scoreShelfItemForBot(
          slot,
          player,
          policyName,
          wickLookup,
          itemCatalogMap,
          cardPackCatalogMap,
          manualPackCatalogMap,
        );
        if (score <= bestScore) continue;

        // Enforce interest reserve only for lower-priority buys (items/packs/off-hand manuals)
        const inkAfter = player.inkDrops - slot.price;
        if (score < 68 && inkAfter < interestReserve && player.inkDrops >= interestReserve) {
          continue;
        }
        bestScore = score;
        bestSlot = i;
      }

      if (bestSlot === -1) break;

      const priceBefore = state.slots[bestSlot].price;
      const buyRes = buyShelfItem(state, player, bestSlot, rng, effectiveConfig);
      if (!buyRes.ok) {
        failedSlots.add(bestSlot);
        boughtInPass = true;
        continue;
      }

      state = buyRes.state;
      player = buyRes.player;
      inkSpent += priceBefore;
      boughtInPass = true;

      switch (buyRes.purchased.category) {
        case 'wick':
          wicksAcquired += 1;
          wicksPurchasedIds.push(buyRes.purchased.wickId);
          break;
        case 'weapon':
          weaponsBought += 1;
          weaponsPurchasedIds.push(buyRes.purchased.weaponId);
          if (buyRes.mergedToTier !== undefined) {
            weaponMerges += 1;
          }
          break;
        case 'item':
          itemsBought += 1;
          itemsPurchasedIds.push(buyRes.purchased.itemId);
          break;
        case 'manual': {
          manualsBought += 1;
          manualPacksPurchasedIds.push(buyRes.purchased.packId ?? buyRes.purchased.id);
          const evalOpts = collectHandEvalOptions(player.wicks, wickLookup);
          let manualPickGuard = 0;
          // Unpack 3-choice / 4-pick-2 manual scroll packs immediately so subsequent shop actions never lock
          while (state.pendingManualPack !== null && manualPickGuard < 12) {
            manualPickGuard += 1;
            const choices = state.pendingManualPack.choices;
            let bestChoiceIdx = 0;
            let bestChoiceScore = -Infinity;
            for (let c = 0; c < choices.length; c++) {
              const score = scoreManualChoiceForBot(choices[c], player, policyName, evalOpts);
              if (score > bestChoiceScore) {
                bestChoiceScore = score;
                bestChoiceIdx = c;
              }
            }
            const prevLevel = player.manualLevels[choices[bestChoiceIdx]] ?? 1;
            const pickRes = pickManualFromPack(state, player, bestChoiceIdx);
            if (pickRes.ok) {
              state = pickRes.state;
              player = pickRes.player;
              manualLevelsGained += Math.max(0, pickRes.newLevel - prevLevel);
            } else {
              const skipRes = skipManualPack(state, player);
              state = skipRes.state;
              player = skipRes.player;
              break;
            }
          }
          break;
        }
        case 'card_pack': {
          cardPacksBought += 1;
          cardPacksPurchasedIds.push(buyRes.purchased.packId ?? buyRes.purchased.id);
          const dominantEl = getDominantNonMiscElement(player, wickLookup);
          const isSpecializedOrSealed =
            buyRes.purchased.guaranteedSeal === true ||
            (buyRes.purchased.packKind !== undefined && buyRes.purchased.packKind !== 'standard');
          const minKeepScore = isSpecializedOrSealed ? 5 : 7;
          let packPickGuard = 0;

          // Pick highest-value valid card(s) (wax seal + dominant element + rank), retrying around 6-copy caps
          while (state.pendingCardPack !== null && packPickGuard < 12) {
            packPickGuard += 1;
            const choices = state.pendingCardPack.choices;
            const rejectedChoiceIndices = new Set<number>();
            let picked = false;

            while (rejectedChoiceIndices.size < choices.length) {
              let bestChoiceIdx = -1;
              let bestCardScore = -1;
              for (let c = 0; c < choices.length; c++) {
                if (rejectedChoiceIndices.has(c)) continue;
                const cardScore = scorePackCardChoiceForBot(
                  choices[c],
                  player,
                  dominantEl,
                  policyName,
                );
                if (cardScore > bestCardScore) {
                  bestCardScore = cardScore;
                  bestChoiceIdx = c;
                }
              }

              if (bestChoiceIdx < 0 || bestCardScore < minKeepScore) {
                break;
              }

              const pickRes = pickCardFromPack(state, player, bestChoiceIdx);
              if (pickRes.ok) {
                state = pickRes.state;
                player = pickRes.player;
                cardsAdded += 1;
                picked = true;
                break;
              }
              rejectedChoiceIndices.add(bestChoiceIdx);
            }

            if (!picked) {
              const skipRes = skipCardPack(state, player);
              state = skipRes.state;
              player = skipRes.player;
              break;
            }
          }
          break;
        }
      }
    }

    // Reroll once if we still have healthy surplus ink and open wick/weapon slots
    const wantsMore =
      player.wicks.length < player.maxWickSlots ||
      player.weapons.length < player.maxWeaponSlots;
    const minInkToReroll = interestReserve + 22;
    if (pass < maxRerolls && wantsMore && player.inkDrops >= minInkToReroll) {
      const rr = rerollShop(state, player, rng, effectiveConfig);
      if (rr.ok) {
        state = rr.state;
        player = rr.player;
        inkSpent += rr.cost;
        rerolls += 1;
        continue;
      }
    }
    break;
  }

  // Late-night deterministic deck services (wax seal / incinerate / dye) when surplus ink remains
  if (
    night >= 3 &&
    policyName !== 'impatient' &&
    canLeaveShop(state) &&
    player.inkDrops >= interestReserve + 24
  ) {
    const dominantEl = getDominantNonMiscElement(player, wickLookup);

    // 1) Apply wax seal to highest-rank unsealed card (prefer matching dominant element)
    let sealTarget: Card | null = null;
    let sealTargetScore = -1;
    for (let i = 0; i < player.deck.length; i++) {
      const card = player.deck[i];
      if (card.seal !== 'none') continue;
      const s = card.rank * 2 + (dominantEl && card.element === dominantEl ? 12 : 0);
      if (s > sealTargetScore) {
        sealTargetScore = s;
        sealTarget = card;
      }
    }
    if (sealTarget) {
      const preferredSeal: ActiveWaxSeal =
        dominantEl === 'frost' ? 'glaze' : dominantEl ? 'cinnabar' : 'gold_wax';
      const sealRes = buyApplyWaxSeal(state, player, sealTarget.id, preferredSeal, effectiveConfig);
      if (sealRes.ok) {
        state = sealRes.state;
        player = sealRes.player;
        inkSpent += sealRes.cost;
        deckServicesUsed += 1;
      }
    }

    // 2) Thin weakest off-element unsealed card for patient/cautious builds when deck > 22
    const minThinFloor = Math.max(effectiveConfig.minDeckSize ?? 15, 22);
    if (
      (policyName === 'patient' || policyName === 'cautious') &&
      player.deck.length > minThinFloor &&
      player.inkDrops >= interestReserve + 24
    ) {
      let thinTarget: Card | null = null;
      let thinScore = Infinity;
      for (let i = 0; i < player.deck.length; i++) {
        const card = player.deck[i];
        if (card.seal !== 'none') continue;
        const s = card.rank + (dominantEl && card.element === dominantEl ? 20 : 0);
        if (s < thinScore) {
          thinScore = s;
          thinTarget = card;
        }
      }
      if (thinTarget) {
        const incRes = buyIncinerateCard(state, player, thinTarget.id, effectiveConfig);
        if (incRes.ok) {
          state = incRes.state;
          player = incRes.player;
          inkSpent += incRes.cost;
          deckServicesUsed += 1;
        }
      }
    }

    // 3) Dye highest-rank off-element card into dominant sect element when surplus remains
    if (dominantEl && player.inkDrops >= interestReserve + 24) {
      let dyeTarget: Card | null = null;
      let dyeScore = -1;
      for (let i = 0; i < player.deck.length; i++) {
        const card = player.deck[i];
        if (card.element === dominantEl) continue;
        const s = card.rank * 2 + (card.seal !== 'none' ? 10 : 0);
        if (s > dyeScore) {
          dyeScore = s;
          dyeTarget = card;
        }
      }
      if (dyeTarget) {
        const dyeRes = buyDyeCardElement(state, player, dyeTarget.id, dominantEl, effectiveConfig);
        if (dyeRes.ok) {
          state = dyeRes.state;
          player = dyeRes.player;
          inkSpent += dyeRes.cost;
          deckServicesUsed += 1;
        }
      }
    }
  }

  // Guarantee shop is in a valid leavable state (clear any pending card/manual packs)
  if (state.pendingCardPack !== null) {
    const skipRes = skipCardPack(state, player);
    state = skipRes.state;
    player = skipRes.player;
  }
  if (state.pendingManualPack !== null) {
    const skipRes = skipManualPack(state, player);
    state = skipRes.state;
    player = skipRes.player;
  }
  if (!canLeaveShop(state)) {
    const skipCard = skipCardPack(state, player);
    state = skipCard.state;
    player = skipCard.player;
    const skipManual = skipManualPack(state, player);
    state = skipManual.state;
    player = skipManual.player;
  }

  return {
    player,
    inkSpent,
    wicksAcquired,
    wicksPurchasedIds,
    weaponsBought,
    weaponMerges,
    weaponsPurchasedIds,
    itemsBought,
    itemsPurchasedIds,
    cardPacksBought,
    cardPacksPurchasedIds,
    manualsBought,
    manualPacksPurchasedIds,
    manualLevelsGained,
    cardsAdded,
    deckServicesUsed,
    rerolls,
  };
}
