import { describe, expect, it, vi } from 'vitest';
import {
  accumulateFormationWalk,
  computeFormationCentroid,
  computeFormationDetonateDamageMult,
  consumeFormationNodesOnDetonate,
  countEnemiesInFormation,
  createFormationState,
  DEFAULT_FORMATION_CONFIG,
  distPointToSegmentSq,
  isEnemyHitByFormation,
  isPointInTriangleOrEnvelope,
  mixFormationStateHash,
  resetFormationState,
  shouldHandDetonateFormation,
  tickFormationNodes,
  tryPlaceFormationNode,
} from '../src/sim/combat/formation';
import { HAND_TYPES_ASCENDING } from '../src/sim/contracts';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: { ADD: 1 },
  },
}));

import {
  generateInkTextures,
  getWalkerTextureKey,
  getWalkerVisualStyle,
  TEXTURE_KEYS,
  WALKER_VISUAL_STYLES,
} from '../src/render/InkTextures';

describe('Ink Array formation engine (src/sim/combat/formation.ts)', () => {
  it('enforces 72px min spacing, FIFO 3-node cap, dash TTL refresh, and 12s TTL expiry', () => {
    const state = createFormationState();

    const p1 = tryPlaceFormationNode(state, 100, 100);
    expect(p1.placed).toBe(true);
    expect(p1.node?.id).toBe(1);
    expect(state.nodes).toHaveLength(1);

    // Too close (< 72px) without refresh -> rejected
    const tooClose = tryPlaceFormationNode(state, 140, 120, DEFAULT_FORMATION_CONFIG, false);
    expect(tooClose.placed).toBe(false);
    expect(tooClose.refreshed).toBe(false);
    expect(state.nodes).toHaveLength(1);

    // Advance TTL by 5s, then dash near existing stake -> refreshes TTL back to 12s
    expect(tickFormationNodes(state, 5.0)).toBe(false);
    expect(state.nodes[0]!.ttl).toBeCloseTo(7.0, 5);
    const dashRefresh = tryPlaceFormationNode(state, 120, 110, DEFAULT_FORMATION_CONFIG, true);
    expect(dashRefresh.placed).toBe(false);
    expect(dashRefresh.refreshed).toBe(true);
    expect(state.nodes[0]!.ttl).toBeCloseTo(DEFAULT_FORMATION_CONFIG.nodeTtlSec, 5);

    // Place 2nd, 3rd, and 4th stakes well spaced -> FIFO evicts id=1
    expect(tryPlaceFormationNode(state, 300, 100).placed).toBe(true);
    expect(tryPlaceFormationNode(state, 200, 280).placed).toBe(true);
    expect(state.nodes.map((n) => n.id)).toEqual([1, 2, 3]);

    expect(tryPlaceFormationNode(state, 420, 280).placed).toBe(true);
    expect(state.nodes.map((n) => n.id)).toEqual([2, 3, 4]);

    // Expire nodes cleanly when TTL hits 0
    state.nodes[0]!.ttl = 0.5;
    expect(tickFormationNodes(state, 0.5)).toBe(true);
    expect(state.nodes.map((n) => n.id)).toEqual([3, 4]);

    resetFormationState(state);
    expect(state.nodes).toHaveLength(0);
    expect(state.walkAccumPx).toBe(0);
    expect(state.nextNodeId).toBe(1);
  });

  it('auto-drops stakes every 260px walked and clamps accumulator if blocked by min spacing', () => {
    const state = createFormationState();
    tryPlaceFormationNode(state, 500, 500);

    // Walk back-and-forth within <72px of (500, 500) accumulating 300px -> blocked, clamped at 260px
    const blocked = accumulateFormationWalk(state, 300, 0, 520, 500);
    expect(blocked.placed).toBe(false);
    expect(state.walkAccumPx).toBe(DEFAULT_FORMATION_CONFIG.walkDistancePerNodePx);
    expect(state.nodes).toHaveLength(1);

    // The very next step moving outside 72px drops immediately
    const dropped = accumulateFormationWalk(state, 60, 0, 580, 500);
    expect(dropped.placed).toBe(true);
    expect(state.nodes).toHaveLength(2);
    expect(state.walkAccumPx).toBeCloseTo(60, 5);
  });

  it('resolves 1-node echo, 2-node chord capsule, and 3-node CW/CCW/degenerate triangle envelopes accurately', () => {
    // Zero-length segment safety
    expect(distPointToSegmentSq(3, 4, 0, 0, 0, 0)).toBe(25);

    const state = createFormationState();
    tryPlaceFormationNode(state, 0, 0);

    // 1 node: radius 95 + enemyRadius 15 = 110
    expect(isEnemyHitByFormation(109, 0, 15, state.nodes)).toBe(true);
    expect(isEnemyHitByFormation(112, 0, 15, state.nodes)).toBe(false);

    // 2 nodes: chord (0,0)-(200,0), halfWidth 24 + enemyRadius 16 = 40
    tryPlaceFormationNode(state, 200, 0);
    expect(isEnemyHitByFormation(100, 39, 16, state.nodes)).toBe(true);
    expect(isEnemyHitByFormation(100, 42, 16, state.nodes)).toBe(false);
    // Round end-cap around (200,0)
    expect(isEnemyHitByFormation(239, 0, 16, state.nodes)).toBe(true);

    // 3 nodes: triangle (0,0), (200,0), (100,180)
    tryPlaceFormationNode(state, 100, 180);
    // Strict interior
    expect(isEnemyHitByFormation(100, 60, 10, state.nodes)).toBe(true);
    // Just outside edge y=0 within 42px envelope + 10px radius = 52px
    expect(isEnemyHitByFormation(100, -50, 10, state.nodes)).toBe(true);
    expect(isEnemyHitByFormation(100, -55, 10, state.nodes)).toBe(false);

    // Both CW and CCW windings agree
    expect(isPointInTriangleOrEnvelope(100, 60, 0, 0, 200, 0, 100, 180, 0)).toBe(true);
    expect(isPointInTriangleOrEnvelope(100, 60, 0, 0, 100, 180, 200, 0, 0)).toBe(true);

    // Degenerate collinear 3-node line still hits enemies within envelope
    expect(isPointInTriangleOrEnvelope(150, 35, 0, 0, 150, 0, 300, 0, 42)).toBe(true);
    expect(isPointInTriangleOrEnvelope(150, 50, 0, 0, 150, 0, 300, 0, 42)).toBe(false);

    // Alive-only enemy counting & centroid
    const enemies = [
      { x: 100, y: 60, radius: 14, hp: 50 }, // inside alive
      { x: 100, y: 60, radius: 14, hp: 0 }, // inside dead (ignored)
      { x: 100, y: -40, radius: 14, hp: 20 }, // on envelope alive
      { x: 500, y: 500, radius: 14, hp: 99 }, // far away
    ];
    expect(countEnemiesInFormation(enemies, state.nodes)).toBe(2);
    expect(countEnemiesInFormation(enemies, [])).toBe(0);

    const centroid = computeFormationCentroid(state.nodes);
    expect(centroid.x).toBeCloseTo(100, 5);
    expect(centroid.y).toBeCloseTo(60, 5);
  });

  it('detonates only on made hands, applies bonus mults, and keeps newest stake only on 3-node full array', () => {
    for (const ht of HAND_TYPES_ASCENDING) {
      expect(shouldHandDetonateFormation(ht)).toBe(ht !== 'high_card');
    }

    expect(computeFormationDetonateDamageMult(0)).toBe(0);
    expect(computeFormationDetonateDamageMult(1)).toBeCloseTo(0.28, 5);
    expect(computeFormationDetonateDamageMult(2)).toBeCloseTo(0.45, 5);
    expect(computeFormationDetonateDamageMult(3)).toBeCloseTo(0.72, 5);
    // 三才阵芯 +0.18 bonus
    expect(computeFormationDetonateDamageMult(3, 0.18)).toBeCloseTo(0.90, 5);
    // Clamped safely at maxDetonateDamageMult
    expect(computeFormationDetonateDamageMult(3, 99)).toBe(DEFAULT_FORMATION_CONFIG.maxDetonateDamageMult);

    // 2-node detonation with keepNodes=1 does NOT retain a node (requires full 3-node 三才墨阵)
    const state2 = createFormationState();
    tryPlaceFormationNode(state2, 0, 0);
    tryPlaceFormationNode(state2, 200, 0);
    const res2 = consumeFormationNodesOnDetonate(state2, 1);
    expect(res2.detonatedNodes).toHaveLength(2);
    expect(res2.keptNodes).toHaveLength(0);
    expect(state2.nodes).toHaveLength(0);

    // 3-node detonation with keepNodes=1 retains newest stake with refreshed 12s TTL
    const state3 = createFormationState();
    tryPlaceFormationNode(state3, 0, 0);
    tryPlaceFormationNode(state3, 200, 0);
    tryPlaceFormationNode(state3, 100, 180);
    tickFormationNodes(state3, 8.0);
    expect(state3.nodes[2]!.ttl).toBeCloseTo(4.0, 5);

    const res3 = consumeFormationNodesOnDetonate(state3, 1);
    expect(res3.detonatedNodes).toHaveLength(3);
    expect(res3.keptNodes).toHaveLength(1);
    expect(state3.nodes).toHaveLength(1);
    expect(state3.nodes[0]!.id).toBe(3);
    expect(state3.nodes[0]!.ttl).toBeCloseTo(DEFAULT_FORMATION_CONFIG.nodeTtlSec, 5);
    expect(state3.walkAccumPx).toBe(0);
  });

  it('guarantees bit-identical zero stateHash drift when formation state is untouched (all 6 other walkers)', () => {
    const idleState = createFormationState();
    const baseHash = 0x811c9dc5;
    expect(mixFormationStateHash(baseHash, idleState)).toBe(baseHash);

    tryPlaceFormationNode(idleState, 120, 240);
    const activeHash = mixFormationStateHash(baseHash, idleState);
    expect(activeHash).not.toBe(baseHash);
  });

  it('pre-registers ART §7-safe pine-jade Formation Master visual style without breaking existing 6 walkers', () => {
    const style = getWalkerVisualStyle('formation_master');
    expect(style).toBe(WALKER_VISUAL_STYLES.formation_master);
    expect(getWalkerTextureKey('formation_master')).toBe(TEXTURE_KEYS.WALKER_FORMATION);
    expect(style.ambientMotif).toBe('formation_glyphs');

    // Distinct from all 6 existing walkers
    const existingIds = [
      'lantern_bearer',
      'book_burner',
      'frost_wanderer',
      'thunder_disciple',
      'faceless_actor',
      'gambler',
    ] as const;
    for (const id of existingIds) {
      expect(WALKER_VISUAL_STYLES[id].textureKey).not.toBe(style.textureKey);
      expect(WALKER_VISUAL_STYLES[id].glowTint).not.toBe(style.glowTint);
      expect(WALKER_VISUAL_STYLES[id].afterimageTint).not.toBe(style.afterimageTint);
      expect(WALKER_VISUAL_STYLES[id].ambientColor).not.toBe(style.ambientColor);
      expect(WALKER_VISUAL_STYLES[id].ambientMotif).not.toBe(style.ambientMotif);
    }

    // ART §7 zero danger-red verification
    const isDangerRed = (hex: number) => {
      const r = (hex >> 16) & 0xff;
      const g = (hex >> 8) & 0xff;
      const b = hex & 0xff;
      return r >= 180 && g <= 115 && b <= 95;
    };
    expect(isDangerRed(style.glowTint)).toBe(false);
    expect(isDangerRed(style.afterimageTint)).toBe(false);
    expect(isDangerRed(style.ambientColor)).toBe(false);

    // Verify generateInkTextures creates WALKER_FORMATION at 64x64 idempotently
    const created = new Map<string, { w: number; h: number }>();
    const noopGrad = { addColorStop() {} };
    const noopCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      roundRect() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      ellipse() {},
      quadraticCurveTo() {},
      bezierCurveTo() {},
      fill() {},
      stroke() {},
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      clip() {},
      fillText() {},
      setLineDash() {},
      createRadialGradient: () => noopGrad,
      createLinearGradient: () => noopGrad,
    };
    const stubScene = {
      textures: {
        exists: (key: string) => created.has(key),
        createCanvas: (key: string, w: number, h: number) => {
          created.set(key, { w, h });
          return { getContext: () => noopCtx, refresh() {} };
        },
      },
    };
    generateInkTextures(stubScene as unknown as import('phaser').Scene);
    expect(created.get(TEXTURE_KEYS.WALKER_FORMATION)).toEqual({ w: 64, h: 64 });
  });

  it('guards all geometry, tick, damage, and empty-detonation functions cleanly against NaN / Infinity', () => {
    const state = createFormationState();
    // Non-finite placement & walk rejected
    expect(tryPlaceFormationNode(state, Number.NaN, 100).placed).toBe(false);
    expect(tryPlaceFormationNode(state, Number.POSITIVE_INFINITY, 100).placed).toBe(false);
    expect(accumulateFormationWalk(state, Number.NaN, 0, 100, 100).placed).toBe(false);
    expect(state.nodes).toHaveLength(0);

    // Empty detonation preserves walk progress cleanly
    state.walkAccumPx = 140;
    const emptyDet = consumeFormationNodesOnDetonate(state, 1);
    expect(emptyDet.detonatedNodes).toHaveLength(0);
    expect(emptyDet.keptNodes).toHaveLength(0);
    expect(state.walkAccumPx).toBe(140);

    // Build 3-node triangle
    tryPlaceFormationNode(state, 0, 0);
    tryPlaceFormationNode(state, 200, 0);
    tryPlaceFormationNode(state, 0, 180);

    // tickFormationNodes with NaN / Infinity must NOT wipe nodes
    expect(tickFormationNodes(state, Number.NaN)).toBe(false);
    expect(tickFormationNodes(state, Number.POSITIVE_INFINITY)).toBe(false);
    expect(state.nodes).toHaveLength(3);
    expect(state.nodes[0]!.ttl).toBeCloseTo(DEFAULT_FORMATION_CONFIG.nodeTtlSec, 5);

    // Geometry hit tests must fail-closed on NaN / Infinity
    expect(isPointInTriangleOrEnvelope(Number.NaN, Number.NaN, 0, 0, 200, 0, 100, 180, 42)).toBe(false);
    expect(
      isPointInTriangleOrEnvelope(
        Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
        0,
        0,
        200,
        0,
        0,
        180,
        42,
      ),
    ).toBe(false);
    expect(isPointInTriangleOrEnvelope(50, 50, 0, 0, 200, 0, 0, 180, Number.NaN)).toBe(false);
    expect(isEnemyHitByFormation(Number.NaN, 50, 10, state.nodes)).toBe(false);
    expect(isEnemyHitByFormation(50, 50, Number.NaN, state.nodes)).toBe(false);

    // countEnemiesInFormation skips NaN HP
    expect(
      countEnemiesInFormation(
        [
          { x: 40, y: 40, radius: 10, hp: Number.NaN },
          { x: 40, y: 40, radius: 10, hp: 30 },
        ],
        state.nodes,
      ),
    ).toBe(1);

    // computeFormationDetonateDamageMult fails closed on NaN / Infinity / fractional < 1
    expect(computeFormationDetonateDamageMult(Number.NaN)).toBe(0);
    expect(computeFormationDetonateDamageMult(Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeFormationDetonateDamageMult(0.5)).toBe(0);
    expect(computeFormationDetonateDamageMult(3, Number.NaN)).toBeCloseTo(0.72, 5);
  });
});
