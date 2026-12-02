/**
 * Pure deterministic Ink Array ("墨阵") geometry & state engine for Walker #7:
 * 「阵图师」(`formation_master` — 走位布阵 × 成牌引阵).
 *
 * Pure TypeScript only — ZERO Phaser, ZERO DOM, ZERO Math.random().
 * Zero-drift guarantee: when `nodes.length === 0 && walkAccumPx === 0 && nextNodeId === 1`
 * (true for all 6 other walkers), `mixFormationStateHash` returns the input hash unchanged
 * and `countEnemiesInFormation` short-circuits in O(1).
 */

import type { HandType } from '../contracts';

export interface FormationNode {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  ttl: number;
  readonly maxTtl: number;
}

export interface FormationState {
  nodes: FormationNode[];
  walkAccumPx: number;
  nextNodeId: number;
}

export interface FormationConfig {
  /** Maximum simultaneous active Ink Array nodes (default 3 = 三才墨阵) */
  readonly maxNodes: number;
  /** Lifetime of each node in seconds (default 13.0s) */
  readonly nodeTtlSec: number;
  /** Walk distance required to auto-drop a node (default 260px) */
  readonly walkDistancePerNodePx: number;
  /** Minimum spacing between active nodes to prevent stacking on spot (default 72px) */
  readonly minNodeSpacingPx: number;
  /** 1-node detonation echo radius in pixels (default 105px) */
  readonly singleNodeRadiusPx: number;
  /** 2-node chord ("双桩墨弦") capsule half-width in pixels (default 28px) */
  readonly chordHalfWidthPx: number;
  /** 3-node triangle ("三才墨阵") outer vertex/edge forgiveness envelope in pixels (default 48px) */
  readonly triangleEnvelopePx: number;
  /** Base spell damage multiplier when detonating 1 / 2 / 3 nodes */
  readonly detonateDamageMult1: number;
  readonly detonateDamageMult2: number;
  readonly detonateDamageMult3: number;
  /** Upper safety clamp on total detonation damage multiplier */
  readonly maxDetonateDamageMult: number;
}

export const DEFAULT_FORMATION_CONFIG: Readonly<FormationConfig> = {
  maxNodes: 3,
  nodeTtlSec: 13.0,
  walkDistancePerNodePx: 260,
  minNodeSpacingPx: 72,
  singleNodeRadiusPx: 105,
  chordHalfWidthPx: 28,
  triangleEnvelopePx: 48,
  detonateDamageMult1: 0.28,
  detonateDamageMult2: 0.45,
  detonateDamageMult3: 0.72,
  maxDetonateDamageMult: 2.0,
};

export interface FormationTargetBody {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hp: number;
}

export interface FormationPlacementResult {
  readonly placed: boolean;
  readonly refreshed: boolean;
  readonly node: FormationNode | null;
}

export interface FormationDetonationConsumeResult {
  readonly detonatedNodes: readonly FormationNode[];
  readonly keptNodes: readonly FormationNode[];
}

export function createFormationState(): FormationState {
  return {
    nodes: [],
    walkAccumPx: 0,
    nextNodeId: 1,
  };
}

export function resetFormationState(state: FormationState): void {
  state.nodes.length = 0;
  state.walkAccumPx = 0;
  state.nextNodeId = 1;
}

export function cloneFormationNodes(nodes: readonly FormationNode[]): FormationNode[] {
  const out: FormationNode[] = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    out[i] = { id: n.id, x: n.x, y: n.y, ttl: n.ttl, maxTtl: n.maxTtl };
  }
  return out;
}

/**
 * Advance node TTLs by `dt` seconds and drop expired nodes in FIFO order.
 * Returns true if at least one node expired.
 */
export function tickFormationNodes(state: FormationState, dt: number): boolean {
  const nodes = state.nodes;
  if (nodes.length === 0 || !Number.isFinite(dt) || dt <= 0) {
    return false;
  }
  let writeIdx = 0;
  let expired = false;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    node.ttl -= dt;
    if (node.ttl > 0) {
      nodes[writeIdx++] = node;
    } else {
      expired = true;
    }
  }
  if (expired) {
    nodes.length = writeIdx;
  }
  return expired;
}

/**
 * Attempt to place a new Ink Array node at `(x, y)`.
 * - Enforces `minNodeSpacingPx` against active nodes to avoid spot-stacking.
 * - When `refreshNearestIfTooClose` is true (e.g. dashing near an existing node),
 *   refreshes that nearest node's TTL instead of wasting the dash.
 * - When at `maxNodes`, evicts the oldest node (FIFO).
 */
export function tryPlaceFormationNode(
  state: FormationState,
  x: number,
  y: number,
  config: Readonly<FormationConfig> = DEFAULT_FORMATION_CONFIG,
  refreshNearestIfTooClose = false,
): FormationPlacementResult {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { placed: false, refreshed: false, node: null };
  }

  const minSpacingSq = config.minNodeSpacingPx * config.minNodeSpacingPx;
  let nearest: FormationNode | null = null;
  let nearestDistSq = Infinity;

  for (let i = 0; i < state.nodes.length; i++) {
    const existing = state.nodes[i]!;
    const dx = x - existing.x;
    const dy = y - existing.y;
    const dSq = dx * dx + dy * dy;
    if (dSq < minSpacingSq && dSq < nearestDistSq) {
      nearest = existing;
      nearestDistSq = dSq;
    }
  }

  if (nearest !== null) {
    if (refreshNearestIfTooClose) {
      nearest.ttl = config.nodeTtlSec;
      return { placed: false, refreshed: true, node: nearest };
    }
    return { placed: false, refreshed: false, node: null };
  }

  const maxNodes = Math.max(1, Math.floor(config.maxNodes));
  while (state.nodes.length >= maxNodes) {
    state.nodes.shift();
  }

  const created: FormationNode = {
    id: state.nextNodeId++,
    x,
    y,
    ttl: config.nodeTtlSec,
    maxTtl: config.nodeTtlSec,
  };
  state.nodes.push(created);
  return { placed: true, refreshed: false, node: created };
}

/**
 * Accumulate player movement `(dx, dy)` and auto-drop an Ink Array node once
 * `walkDistancePerNodePx` has been traversed. If spacing blocks placement,
 * clamps `walkAccumPx` at the threshold so stepping clear immediately drops the stake.
 */
export function accumulateFormationWalk(
  state: FormationState,
  dx: number,
  dy: number,
  x: number,
  y: number,
  config: Readonly<FormationConfig> = DEFAULT_FORMATION_CONFIG,
): FormationPlacementResult {
  const stepDist = Math.hypot(dx, dy);
  if (!Number.isFinite(stepDist) || stepDist <= 0) {
    return { placed: false, refreshed: false, node: null };
  }
  const threshold = Math.max(1, config.walkDistancePerNodePx);
  state.walkAccumPx += stepDist;
  if (state.walkAccumPx < threshold) {
    return { placed: false, refreshed: false, node: null };
  }

  const result = tryPlaceFormationNode(state, x, y, config, false);
  if (result.placed) {
    // Cap carryover so large dash/rescue jumps never double-trigger on the next tick.
    state.walkAccumPx = Math.min(state.walkAccumPx - threshold, threshold * 0.5);
  } else {
    state.walkAccumPx = threshold;
  }
  return result;
}

/**
 * Only made hands (Pair or better) detonate the Ink Array.
 * High Card (`high_card`) preserves active nodes so players can safely dump junk cards.
 */
export function shouldHandDetonateFormation(handType: HandType): boolean {
  return handType !== 'high_card';
}

/** Exact squared Euclidean distance from point P to line segment AB. */
export function distPointToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-8) {
    return apx * apx + apy * apy;
  }
  let t = (apx * abx + apy * aby) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

/**
 * Returns true if `(px, py)` lies inside triangle ABC (both CW and CCW winding)
 * OR within `envelopePx` of any edge/vertex of ABC (naturally covering degenerate
 * collinear 3-node lines as well).
 */
export function isPointInTriangleOrEnvelope(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  envelopePx: number,
): boolean {
  if (
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(envelopePx)
  ) {
    return false;
  }

  const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area2) > 1e-6) {
    const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
    const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
    const hasNeg = c1 < 0 || c2 < 0 || c3 < 0;
    const hasPos = c1 > 0 || c2 > 0 || c3 > 0;
    if (!(hasNeg && hasPos)) {
      return true;
    }
  }

  const safeEnv = Math.max(0, envelopePx);
  const envSq = safeEnv * safeEnv;
  if (distPointToSegmentSq(px, py, ax, ay, bx, by) <= envSq) return true;
  if (distPointToSegmentSq(px, py, bx, by, cx, cy) <= envSq) return true;
  if (distPointToSegmentSq(px, py, cx, cy, ax, ay) <= envSq) return true;
  return false;
}

/**
 * Determine whether an enemy body `(enemyX, enemyY, enemyRadius)` is covered by
 * the current Ink Array:
 * - 1 node: echo pulse circle (`singleNodeRadiusPx + enemyRadius`)
 * - 2 nodes: chord capsule (`chordHalfWidthPx + enemyRadius`)
 * - 3 nodes: closed triangle + outer envelope (`triangleEnvelopePx + enemyRadius`)
 */
export function isEnemyHitByFormation(
  enemyX: number,
  enemyY: number,
  enemyRadius: number,
  nodes: readonly FormationNode[],
  config: Readonly<FormationConfig> = DEFAULT_FORMATION_CONFIG,
): boolean {
  const count = nodes.length;
  if (
    count <= 0 ||
    !Number.isFinite(enemyX) ||
    !Number.isFinite(enemyY) ||
    !Number.isFinite(enemyRadius)
  ) {
    return false;
  }
  const r = Math.max(0, enemyRadius);

  if (count === 1) {
    const n0 = nodes[0]!;
    const dx = enemyX - n0.x;
    const dy = enemyY - n0.y;
    const reach = config.singleNodeRadiusPx + r;
    return dx * dx + dy * dy <= reach * reach;
  }

  if (count === 2) {
    const n0 = nodes[0]!;
    const n1 = nodes[1]!;
    const reach = config.chordHalfWidthPx + r;
    return distPointToSegmentSq(enemyX, enemyY, n0.x, n0.y, n1.x, n1.y) <= reach * reach;
  }

  const n0 = nodes[0]!;
  const n1 = nodes[1]!;
  const n2 = nodes[2]!;
  return isPointInTriangleOrEnvelope(
    enemyX,
    enemyY,
    n0.x,
    n0.y,
    n1.x,
    n1.y,
    n2.x,
    n2.y,
    config.triangleEnvelopePx + r,
  );
}

/**
 * Count alive enemies currently inside (or on the envelope of) the active Ink Array.
 * Short-circuits in O(1) when `nodes.length === 0`.
 */
export function countEnemiesInFormation(
  enemies: readonly FormationTargetBody[],
  nodes: readonly FormationNode[],
  config: Readonly<FormationConfig> = DEFAULT_FORMATION_CONFIG,
): number {
  if (nodes.length === 0 || enemies.length === 0) {
    return 0;
  }
  let count = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i]!;
    if (!(e.hp > 0)) continue;
    if (isEnemyHitByFormation(e.x, e.y, e.radius, nodes, config)) {
      count += 1;
    }
  }
  return count;
}

/** Compute centroid of active Ink Array nodes (for detonation FX and SimEvent coordinates). */
export function computeFormationCentroid(nodes: readonly FormationNode[]): { x: number; y: number } {
  const len = nodes.length;
  if (len === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < len; i++) {
    sx += nodes[i]!.x;
    sy += nodes[i]!.y;
  }
  return { x: sx / len, y: sy / len };
}

/**
 * Compute follow-up spell damage multiplier for detonating `nodeCount` nodes,
 * incorporating optional `formationDetonateBonusMult` (e.g. +0.18 from 「三才阵芯」).
 */
export function computeFormationDetonateDamageMult(
  nodeCount: number,
  bonusMult = 0,
  config: Readonly<FormationConfig> = DEFAULT_FORMATION_CONFIG,
): number {
  if (!Number.isFinite(nodeCount)) return 0;
  const count = Math.floor(nodeCount);
  if (count <= 0) return 0;
  const base =
    count >= 3
      ? config.detonateDamageMult3
      : count === 2
        ? config.detonateDamageMult2
        : config.detonateDamageMult1;
  const safeBonus = Number.isFinite(bonusMult) && bonusMult > 0 ? bonusMult : 0;
  return Math.min(config.maxDetonateDamageMult, base + safeBonus);
}

/**
 * Consume active Ink Array nodes upon detonation.
 * - Early-returns without wiping walk progress if the formation is empty.
 * - Snapshots all detonated nodes before mutating state.
 * - `keepNodes` (e.g. `1` from 「八卦走马灯」) retains the newest `keepNodes` stakes
 *   with refreshed TTL ONLY when detonating a full 「三才墨阵」(`detonatedNodes.length >= config.maxNodes`).
 * - Resets `walkAccumPx` to 0 to avoid an unintended same-frame replacement.
 */
export function consumeFormationNodesOnDetonate(
  state: FormationState,
  keepNodes = 0,
  config: Readonly<FormationConfig> = DEFAULT_FORMATION_CONFIG,
): FormationDetonationConsumeResult {
  if (state.nodes.length === 0) {
    return { detonatedNodes: [], keptNodes: [] };
  }
  const detonatedNodes = cloneFormationNodes(state.nodes);
  const fullFormation = detonatedNodes.length >= Math.max(2, Math.floor(config.maxNodes));
  const safeKeep =
    fullFormation && Number.isFinite(keepNodes) && keepNodes > 0
      ? Math.min(Math.floor(keepNodes), detonatedNodes.length - 1)
      : 0;

  if (safeKeep > 0) {
    const keptSlice = state.nodes.slice(state.nodes.length - safeKeep);
    for (let i = 0; i < keptSlice.length; i++) {
      keptSlice[i]!.ttl = config.nodeTtlSec;
    }
    state.nodes = keptSlice;
  } else {
    state.nodes.length = 0;
  }
  state.walkAccumPx = 0;

  return {
    detonatedNodes,
    keptNodes: cloneFormationNodes(state.nodes),
  };
}

/**
 * Mix Ink Array formation state into FNV-1a deterministic state hash.
 * Strict zero-drift invariant: returns `hash` UNCHANGED when state is untouched/idle
 * (i.e. all 6 non-formation walkers).
 */
export function mixFormationStateHash(hash: number, state: FormationState): number {
  if (state.nodes.length === 0 && state.walkAccumPx === 0 && state.nextNodeId === 1) {
    return hash;
  }
  const mix = (h: number, v: number): number => Math.imul((h ^ (v | 0)) >>> 0, 16777619) >>> 0;
  let h = mix(hash, state.nodes.length);
  h = mix(h, Math.round(state.walkAccumPx * 10));
  h = mix(h, state.nextNodeId);
  for (let i = 0; i < state.nodes.length; i++) {
    const n = state.nodes[i]!;
    h = mix(h, n.id);
    h = mix(h, Math.round(n.x * 10));
    h = mix(h, Math.round(n.y * 10));
    h = mix(h, Math.round(n.ttl * 100));
  }
  return h;
}
