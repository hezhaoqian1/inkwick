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
import { ArenaRenderer } from '../src/render/ArenaRenderer';
import { SynthAudio } from '../src/audio/SynthAudio';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';

describe('Ink Array formation engine (src/sim/combat/formation.ts)', () => {
  it('enforces 72px min spacing, FIFO 3-node cap, dash TTL refresh, and 13s TTL expiry', () => {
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

    // Advance TTL by 5s, then dash near existing stake -> refreshes TTL back to nodeTtlSec (13s)
    expect(tickFormationNodes(state, 5.0)).toBe(false);
    expect(state.nodes[0]!.ttl).toBeCloseTo(DEFAULT_FORMATION_CONFIG.nodeTtlSec - 5.0, 5);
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

    // 1 node: radius 105 + enemyRadius 15 = 120
    expect(isEnemyHitByFormation(119, 0, 15, state.nodes)).toBe(true);
    expect(isEnemyHitByFormation(122, 0, 15, state.nodes)).toBe(false);

    // 2 nodes: chord (0,0)-(200,0), halfWidth 28 + enemyRadius 16 = 44
    tryPlaceFormationNode(state, 200, 0);
    expect(isEnemyHitByFormation(100, 43, 16, state.nodes)).toBe(true);
    expect(isEnemyHitByFormation(100, 46, 16, state.nodes)).toBe(false);
    // Round end-cap around (200,0)
    expect(isEnemyHitByFormation(243, 0, 16, state.nodes)).toBe(true);

    // 3 nodes: triangle (0,0), (200,0), (100,180)
    tryPlaceFormationNode(state, 100, 180);
    // Strict interior
    expect(isEnemyHitByFormation(100, 60, 10, state.nodes)).toBe(true);
    // Just outside edge y=0 within 48px envelope + 10px radius = 58px
    expect(isEnemyHitByFormation(100, -56, 10, state.nodes)).toBe(true);
    expect(isEnemyHitByFormation(100, -61, 10, state.nodes)).toBe(false);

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

    // 3-node detonation with keepNodes=1 retains newest stake with refreshed 13s TTL
    const state3 = createFormationState();
    tryPlaceFormationNode(state3, 0, 0);
    tryPlaceFormationNode(state3, 200, 0);
    tryPlaceFormationNode(state3, 100, 180);
    tickFormationNodes(state3, 8.0);
    expect(state3.nodes[2]!.ttl).toBeCloseTo(DEFAULT_FORMATION_CONFIG.nodeTtlSec - 8.0, 5);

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

  it('renders 1/2/3-node Ink Arrays and Ember/Frost detonations with zero earcut, zero ART §7 danger-red strokes, reduced-motion & reset safety', () => {
    const isDangerRed = (hex: number) => {
      const r = (hex >> 16) & 0xff;
      const g = (hex >> 8) & 0xff;
      const b = hex & 0xff;
      return r >= 180 && g <= 115 && b <= 95;
    };

    const graphicsList: Array<{
      depth: number;
      clearCount: number;
      triangleOps: number;
      lineOps: number;
      earcutOps: number;
      strokeColors: number[];
      fillColors: number[];
    }> = [];
    const textList: Array<{ text: string; visible: boolean; depth: number }> = [];

    const makeGraphics = () => {
      const rec = {
        depth: 0,
        clearCount: 0,
        triangleOps: 0,
        lineOps: 0,
        earcutOps: 0,
        strokeColors: [] as number[],
        fillColors: [] as number[],
      };
      graphicsList.push(rec);
      const g: Record<string, unknown> = {
        visible: true,
        setDepth(d: number) { rec.depth = d; return g; },
        setScrollFactor() { return g; },
        setVisible(v: boolean) { g.visible = v; return g; },
        clear() { rec.clearCount += 1; return g; },
        fillStyle(color: number) { rec.fillColors.push(color); return g; },
        fillRect() { return g; },
        fillRoundedRect() { return g; },
        fillCircle() { rec.earcutOps += 1; return g; },
        fillEllipse() { return g; },
        fillTriangle() { rec.triangleOps += 1; return g; },
        lineStyle(_w: number, color: number) { rec.strokeColors.push(color); return g; },
        strokeRect() { return g; },
        strokeRoundedRect() { return g; },
        strokeCircle() { rec.earcutOps += 1; return g; },
        lineBetween() { rec.lineOps += 1; return g; },
        beginPath() { return g; },
        moveTo() { return g; },
        lineTo() { rec.lineOps += 1; return g; },
        arc() { rec.earcutOps += 1; return g; },
        closePath() { return g; },
        strokePath() { return g; },
        fillPath() { rec.earcutOps += 1; return g; },
        destroy() {},
      };
      return g;
    };

    const makeImage = () => {
      const img: Record<string, unknown> = {
        visible: true,
        texture: { key: '' },
        setOrigin() { return img; },
        setDepth() { return img; },
        setBlendMode() { return img; },
        setDisplaySize() { return img; },
        setScrollFactor() { return img; },
        setScale() { return img; },
        setAlpha() { return img; },
        setVisible(v: boolean) { img.visible = v; return img; },
        setPosition() { return img; },
        setRotation() { return img; },
        setTint() { return img; },
        setTintFill() { return img; },
        clearTint() { return img; },
        setTexture(k: string) { (img.texture as { key: string }).key = k; return img; },
        destroy() {},
      };
      return img;
    };

    const makeText = (_x: number, _y: number, txt: string) => {
      const rec = { text: txt, visible: true, depth: 0 };
      textList.push(rec);
      const t: Record<string, unknown> = {
        get text() { return rec.text; },
        get visible() { return rec.visible; },
        width: 40,
        setText(v: string) { rec.text = v; return t; },
        setColor() { return t; },
        setStroke() { return t; },
        setFontFamily() { return t; },
        setFontSize() { return t; },
        setOrigin() { return t; },
        setDepth(d: number) { rec.depth = d; return t; },
        setScrollFactor() { return t; },
        setVisible(v: boolean) { rec.visible = v; return t; },
        setPosition() { return t; },
        setScale() { return t; },
        setAlpha() { return t; },
        setResolution() { return t; },
        destroy() {},
      };
      return t;
    };

    const makeContainer = () => {
      const c: Record<string, unknown> = {
        visible: true,
        setScrollFactor() { return c; },
        setDepth() { return c; },
        setVisible(v: boolean) { c.visible = v; return c; },
        setPosition() { return c; },
        setRotation() { return c; },
        setY() { return c; },
        setAlpha() { return c; },
        setScale() { return c; },
        add() { return c; },
        destroy() {},
      };
      return c;
    };

    const scene = {
      scale: { width: 1280, height: 720 },
      cameras: { main: { width: 1280, height: 720, scrollX: 0, scrollY: 0, setBounds() {} } },
      textures: { exists: () => true },
      add: {
        rectangle: () => ({ setDepth() { return this; }, destroy() {} }),
        tileSprite: () => ({ setDepth() { return this; }, destroy() {} }),
        graphics: makeGraphics,
        image: makeImage,
        text: makeText,
        container: makeContainer,
      },
    };

    const renderer = new ArenaRenderer(scene as unknown as import('phaser').Scene, DEFAULT_ARENA_CONFIG);
    const formGfx = graphicsList.find((g) => g.depth === 6.0)!;
    const formLabel = textList.find((t) => t.depth === 6.2)!;
    expect(formGfx).toBeDefined();
    expect(formLabel).toBeDefined();

    const sim = new CombatSim({ seed: 'form-render-test', walkerId: 'lantern_bearer' });
    const baseSnap = sim.getSnapshot();

    // 1) Idle (non-formation walker): 0 clear/draw ops and label remains hidden
    renderer.render(baseSnap, 1 / 60, [], null);
    expect(formGfx.clearCount).toBe(0);
    expect(formGfx.triangleOps).toBe(0);
    expect(formGfx.earcutOps).toBe(0);
    expect(formLabel.visible).toBe(false);

    // 2) 1-node array + 1-node Ember detonation: guide ring drawn, label hidden, ZERO danger-red strokes
    renderer.render(
      {
        ...baseSnap,
        formationNodes: [{ id: 1, x: 400, y: 300, ttl: 10, maxTtl: 12 }],
        formationEnemyCount: 2,
        formationDetonations: [
          {
            id: 10,
            nodes: [{ x: 400, y: 300 }],
            centroidX: 400,
            centroidY: 300,
            element: 'ember',
            enemiesHit: 2,
            timer: 0.2,
            duration: 0.42,
          },
        ],
      },
      1 / 60,
      [],
      null,
    );
    expect(formGfx.earcutOps).toBe(0);
    expect(formLabel.visible).toBe(false);
    expect(formGfx.strokeColors.some(isDangerRed)).toBe(false);
    expect(formGfx.fillColors.some(isDangerRed)).toBe(false);

    // 3) 2-node chord (墨弦) + 2-node Ember detonation + fractional enemyCount guard
    renderer.render(
      {
        ...baseSnap,
        formationNodes: [
          { id: 1, x: 400, y: 300, ttl: 10, maxTtl: 12 },
          { id: 2, x: 640, y: 300, ttl: 11, maxTtl: 12 },
        ],
        formationEnemyCount: 0.5, // fractional < 1 must NOT show "0敌"
      },
      1 / 60,
      [],
      null,
    );
    expect(formLabel.visible).toBe(false);

    renderer.render(
      {
        ...baseSnap,
        formationNodes: [
          { id: 1, x: 400, y: 300, ttl: 10, maxTtl: 12 },
          { id: 2, x: 640, y: 300, ttl: 11, maxTtl: 12 },
        ],
        formationEnemyCount: 3,
        formationDetonations: [
          {
            id: 11,
            nodes: [
              { x: 400, y: 300 },
              { x: 640, y: 300 },
            ],
            centroidX: 520,
            centroidY: 300,
            element: 'ember',
            enemiesHit: 3,
            timer: 0.22,
            duration: 0.42,
          },
          {
            // NaN timer detonation must be skipped cleanly
            id: 12,
            nodes: [{ x: 400, y: 300 }],
            centroidX: 400,
            centroidY: 300,
            element: 'ember',
            enemiesHit: 1,
            timer: Number.NaN,
            duration: 0.42,
          },
        ],
      },
      1 / 60,
      [],
      null,
    );
    expect(formLabel.visible).toBe(true);
    expect(formLabel.text).toBe('墨弦 · 3敌');
    expect(formGfx.strokeColors.some(isDangerRed)).toBe(false);

    // 4) 3-node 三才墨阵 + 3-node Ember detonation (normal vs reduced-motion)
    const active3Snap = {
      ...baseSnap,
      formationNodes: [
        { id: 1, x: 400, y: 300, ttl: 10, maxTtl: 12 },
        { id: 2, x: 640, y: 300, ttl: 11, maxTtl: 12 },
        { id: 3, x: 520, y: 500, ttl: 12, maxTtl: 12 },
      ],
      formationEnemyCount: 4,
      formationDetonations: [
        {
          id: 13,
          nodes: [
            { x: 400, y: 300 },
            { x: 640, y: 300 },
            { x: 520, y: 500 },
          ],
          centroidX: 520,
          centroidY: 366,
          element: 'ember' as const,
          enemiesHit: 4,
          timer: 0.25,
          duration: 0.42,
        },
      ],
    };
    const linesBeforeNormal = formGfx.lineOps;
    renderer.render(active3Snap, 1 / 60, [], null);
    const linesNormal = formGfx.lineOps - linesBeforeNormal;
    expect(formGfx.earcutOps).toBe(0);
    expect(formGfx.triangleOps).toBeGreaterThanOrEqual(3);
    expect(formLabel.visible).toBe(true);
    expect(formLabel.text).toBe('三才阵 · 4敌');
    expect(formGfx.strokeColors.some(isDangerRed)).toBe(false);
    expect(formGfx.fillColors.some(isDangerRed)).toBe(false);

    // Reduced motion skips the secondary gold inner shockwave ring (strictly fewer line ops)
    renderer.setReduceScreenMotion(true);
    const linesBeforeReduced = formGfx.lineOps;
    renderer.render(active3Snap, 1 / 60, [], null);
    const linesReduced = formGfx.lineOps - linesBeforeReduced;
    expect(linesReduced).toBeLessThan(linesNormal);
    renderer.setReduceScreenMotion(false);

    // 5) resetTransientVfx clears graphics and hides label cleanly
    renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
    expect(formLabel.visible).toBe(false);

    // 6) Returning to empty clears once and skips redundant clears on subsequent frames
    renderer.render(active3Snap, 1 / 60, [], null);
    renderer.render(baseSnap, 1 / 60, [], null);
    const clearsAfterReturn = formGfx.clearCount;
    expect(formLabel.visible).toBe(false);
    renderer.render(baseSnap, 1 / 60, [], null);
    expect(formGfx.clearCount).toBe(clearsAfterReturn);

    renderer.destroy();
  });

  it('exercises SynthAudio.playFormationNodePlace and playFormationDetonate with a mock running Web AudioContext', () => {
    interface MockOsc {
      type: string;
      startTime: number;
      stopTime: number;
      freqValues: number[];
      gainRamps: Array<{ kind: string; value: number; time: number }>;
    }
    const createdOscs: MockOsc[] = [];
    let mockTime = 1.0;

    class MockAudioContext {
      state = 'running';
      sampleRate = 44100;
      destination = {};
      get currentTime() {
        return mockTime;
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createBuffer(_ch: number, len: number) {
        const arr = new Float32Array(len);
        return { getChannelData: () => arr };
      }
      createGain() {
        const ramps: Array<{ kind: string; value: number; time: number }> = [];
        return {
          gain: {
            value: 1,
            setValueAtTime(v: number, t: number) { ramps.push({ kind: 'set', value: v, time: t }); },
            linearRampToValueAtTime(v: number, t: number) { ramps.push({ kind: 'lin', value: v, time: t }); },
            exponentialRampToValueAtTime(v: number, t: number) { ramps.push({ kind: 'exp', value: v, time: t }); },
            setTargetAtTime(v: number, t: number) { ramps.push({ kind: 'tgt', value: v, time: t }); },
          },
          _ramps: ramps,
          connect() {},
        };
      }
      createOscillator() {
        const rec: MockOsc = { type: 'sine', startTime: -1, stopTime: -1, freqValues: [], gainRamps: [] };
        createdOscs.push(rec);
        return {
          get type() { return rec.type; },
          set type(v: string) { rec.type = v; },
          frequency: {
            setValueAtTime(v: number) { rec.freqValues.push(v); },
            exponentialRampToValueAtTime(v: number) { rec.freqValues.push(v); },
          },
          connect(node: { _ramps?: Array<{ kind: string; value: number; time: number }> }) {
            if (node && node._ramps) rec.gainRamps = node._ramps;
          },
          start(t: number) { rec.startTime = t; },
          stop(t: number) { rec.stopTime = t; },
        };
      }
    }

    const gObj = globalThis as unknown as { AudioContext?: unknown };
    const prevAudioCtx = gObj.AudioContext;
    gObj.AudioContext = MockAudioContext;

    try {
      const audio = new SynthAudio();

      // Invalid / fractional < 1 nodeCounts rejected cleanly (0 oscillators)
      audio.playFormationNodePlace(Number.NaN);
      audio.playFormationNodePlace(0);
      audio.playFormationNodePlace(0.5);
      audio.playFormationDetonate(Number.NaN, 3);
      audio.playFormationDetonate(0.9, 3);
      expect(createdOscs).toHaveLength(0);

      // Negative currentTime rejected cleanly
      mockTime = -0.5;
      audio.playFormationNodePlace(2);
      audio.playFormationDetonate(3, 4);
      expect(createdOscs).toHaveLength(0);

      // Muted silences cleanly
      mockTime = 1.0;
      audio.setMuted(true);
      audio.playFormationNodePlace(3);
      audio.playFormationDetonate(3, 4);
      expect(createdOscs).toHaveLength(0);
      audio.setMuted(false);

      // 1-node place -> 1 oscillator; immediate repeat within 0.075s throttled
      audio.playFormationNodePlace(1);
      expect(createdOscs).toHaveLength(1);
      mockTime = 1.03;
      audio.playFormationNodePlace(2);
      expect(createdOscs).toHaveLength(1);

      // After cooldown, 3-node place -> 2 oscillators (click + closure shimmer)
      mockTime = 1.2;
      audio.playFormationNodePlace(3);
      expect(createdOscs).toHaveLength(3);

      // 3-node detonate -> 4 pentatonic oscillators; immediate repeat within 0.12s throttled
      mockTime = 1.5;
      audio.playFormationDetonate(3, 5);
      expect(createdOscs).toHaveLength(7);
      mockTime = 1.55;
      audio.playFormationDetonate(2, 2);
      expect(createdOscs).toHaveLength(7);

      // resetTransient resets cooldowns so immediate detonate works again
      audio.resetTransient();
      audio.playFormationDetonate(2, 2);
      expect(createdOscs).toHaveLength(9);

      // handleFormation dispatches stake placement & detonation once per unique id and ignores repeats
      mockTime = 2.0;
      const beforeHandle = createdOscs.length;
      const sampleNodes = [{ id: 101, x: 300, y: 300, ttl: 12, maxTtl: 12 }];
      audio.handleFormation(sampleNodes, undefined);
      expect(createdOscs.length).toBe(beforeHandle + 1);
      mockTime = 2.3;
      audio.handleFormation(sampleNodes, undefined); // same id -> no duplicate SFX
      expect(createdOscs.length).toBe(beforeHandle + 1);

      const sampleDets = [
        {
          id: 201,
          nodes: [
            { x: 300, y: 300 },
            { x: 500, y: 300 },
            { x: 400, y: 480 },
          ],
          centroidX: 400,
          centroidY: 360,
          element: 'frost' as const,
          enemiesHit: 3,
          timer: 0.4,
          duration: 0.42,
        },
      ];
      audio.handleFormation(sampleNodes, sampleDets);
      expect(createdOscs.length).toBe(beforeHandle + 5); // 3-node detonate = 4 pentatonic oscillators
      mockTime = 2.8;
      audio.handleFormation(sampleNodes, sampleDets); // same det id -> no duplicate SFX
      expect(createdOscs.length).toBe(beforeHandle + 5);

      // Clearing both empties seen sets cleanly
      audio.handleFormation(undefined, undefined);

      // Every scheduled oscillator has strictly positive gain targets and valid increasing times
      for (const osc of createdOscs) {
        expect(osc.startTime).toBeGreaterThanOrEqual(0);
        expect(osc.stopTime).toBeGreaterThan(osc.startTime);
        for (const r of osc.gainRamps) {
          expect(r.value).toBeGreaterThan(0);
          expect(Number.isFinite(r.time)).toBe(true);
        }
      }

      audio.destroy();
    } finally {
      if (prevAudioCtx === undefined) {
        delete gObj.AudioContext;
      } else {
        gObj.AudioContext = prevAudioCtx;
      }
    }
  });

  it('wires CombatSim Ink Array lifecycle (dash/walk stakes, high_card preserve, made-hand detonate, Boss 35% shared cap, and zero drift on existing 6 walkers)', () => {
    // 1) Zero-drift check on existing 6 walkers (exact 10-species N7 stateHashes!)
    const expectedN7Hashes: ReadonlyArray<readonly [import('../src/sim/contracts').WalkerId, number]> = [
      ['lantern_bearer', 3361683747],
      ['book_burner', 2756059078],
      ['frost_wanderer', 19990754],
      ['thunder_disciple', 4206466341],
      ['faceless_actor', 2014611766],
      ['gambler', 2652177792],
    ];
    for (const [walkerId, expectedHash] of expectedN7Hashes) {
      const sim = new CombatSim({ seed: `hash-n7-${walkerId}`, walkerId, night: 7 });
      for (let t = 0; t < 360; t++) {
        sim.step({ moveX: Math.cos(t * 0.05), moveY: Math.sin(t * 0.05), dash: t % 90 === 0 });
      }
      expect(sim.getStateHash()).toBe(expectedHash);
      expect(sim.getFormationNodes()).toHaveLength(0);
      expect(sim.getSnapshot().formationNodes).toBeUndefined();
    }

    // 2) Formation Master runtime lifecycle (strongly typed WalkerId = 'formation_master')
    const sim = new CombatSim({
      seed: 'form-sim-lifecycle',
      walkerId: 'formation_master',
      startingDeck: [
        { id: 'c1', element: 'ember', rank: 5, seal: 'none' },
        { id: 'c2', element: 'ember', rank: 5, seal: 'none' },
        { id: 'c3', element: 'thunder', rank: 9, seal: 'none' },
        { id: 'c4', element: 'thunder', rank: 2, seal: 'none' },
        { id: 'c5', element: 'shadow', rank: 8, seal: 'none' },
        { id: 'c6', element: 'ember', rank: 7, seal: 'none' },
      ],
      startingWeapons: [],
      openingDrawCount: 6,
    });

    // Dash drops stake #1 at player origin
    sim.step({ moveX: 1, moveY: 0, dash: true });
    expect(sim.getFormationNodes()).toHaveLength(1);
    const snap1 = sim.getSnapshot();
    expect(snap1.formationNodes).toHaveLength(1);

    // Walk right then down to build 3-node 三才墨阵
    for (let t = 0; t < 80; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
    }
    for (let t = 0; t < 80; t++) {
      sim.step({ moveX: 0, moveY: 1, dash: false });
    }
    expect(sim.getFormationNodes().length).toBeGreaterThanOrEqual(2);
    // Drop final stake via dash if still 2
    if (sim.getFormationNodes().length < 3) {
      sim.step({ moveX: -1, moveY: 0, dash: true });
    }
    expect(sim.getFormationNodes()).toHaveLength(3);

    // Spawn a high-HP enemy inside the triangle centroid
    const nodes = sim.getFormationNodes();
    const cx = (nodes[0]!.x + nodes[1]!.x + nodes[2]!.x) / 3;
    const cy = (nodes[0]!.y + nodes[1]!.y + nodes[2]!.y) / 3;
    const enemy = sim.spawnEnemy('inkstone_golem', cx, cy, { hpMult: 20 });
    expect(sim.getFormationEnemyCount()).toBeGreaterThanOrEqual(1);
    expect(sim.getSnapshot().formationEnemyCount).toBeGreaterThanOrEqual(1);

    // Casting a High Card (single card) MUST preserve the 3-node array!
    const hand = sim.getSnapshot().cards.hand;
    const singleIdx = hand.findIndex((c) => c.rank !== 5);
    expect(singleIdx).toBeGreaterThanOrEqual(0);
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [singleIdx] });
    expect(sim.getFormationNodes()).toHaveLength(3);

    // Wait out 1.0s cast cooldown
    for (let t = 0; t < 70; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }

    // Find pair (rank 5) and cast made hand -> MUST detonate all 3 stakes, damage enclosed enemy, and spawn detonation VFX!
    const handAfter = sim.getSnapshot().cards.hand;
    const pairIndices: number[] = [];
    for (let i = 0; i < handAfter.length; i++) {
      if (handAfter[i]!.rank === 5) pairIndices.push(i);
    }
    expect(pairIndices.length).toBe(2);
    const hpBeforeDet = enemy.hp;
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: pairIndices });
    expect(sim.getFormationNodes()).toHaveLength(0);
    expect(enemy.hp).toBeLessThan(hpBeforeDet);
    // Non-frost 3-node 三才墨阵 detonation applies 「墨阵暂缚」 tactical 30% slow (0.70x speed for ~1.8s)
    expect(enemy.slowTimer).toBeGreaterThanOrEqual(1.7);
    expect(enemy.slowTimer).toBeLessThanOrEqual(1.85);
    expect(enemy.slowFactor).toBeCloseTo(0.7, 5);
    const detSnap = sim.getSnapshot();
    expect(detSnap.formationDetonations).toHaveLength(1);
    expect(detSnap.formationDetonations![0]!.nodes).toHaveLength(3);
    expect(detSnap.formationDetonations![0]!.enemiesHit).toBeGreaterThanOrEqual(1);

    // Detonation burst expires cleanly after 0.42s (26 ticks at 60Hz)
    for (let t = 0; t < 28; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(sim.getSnapshot().formationDetonations).toBeUndefined();

    // Reset clears active stakes & bursts cleanly
    sim.step({ moveX: 1, moveY: 0, dash: true });
    expect(sim.getFormationNodes()).toHaveLength(1);
    sim.reset();
    expect(sim.getFormationNodes()).toHaveLength(0);
    expect(sim.getSnapshot().formationNodes).toBeUndefined();
  });

  it('enforces shared 35% Boss single-cast cap across main spell + array detonation and honors formationKeepNodes/BonusMult modifiers', () => {
    const stubCardEngine: import('../src/sim/contracts').CardEnginePort = {
      getHand: () => [
        { id: 's1', element: 'ember', rank: 10, seal: 'none' },
        { id: 's2', element: 'ember', rank: 10, seal: 'none' },
      ],
      getDrawPileCount: () => 10,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0,
      tick: () => ({}),
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => ({
        handType: 'pair',
        playedCardIds: ['s1', 's2'],
        scoringCardIds: ['s1', 's2'],
        baseChips: 1000,
        baseMult: 100,
        finalChips: 1000,
        finalMult: 100,
        finalScore: 100_000,
        primaryElement: 'ember',
        fusionType: null,
        steps: [],
        retriggerCount: 0,
        shatteredCardIds: [],
        returnedCardIds: [],
        bonusDrawCount: 0,
        inkDropDelta: 0,
        spellModifiers: {
          formationDetonateBonusMult: 0.18,
          formationKeepNodes: 1,
        },
      }),
    };

    const sim = new CombatSim({
      seed: 'form-boss-cap',
      walkerId: 'formation_master',
      night: 7,
      startingWeapons: [],
      startingStats: { damagePct: 50 },
      cardEngine: stubCardEngine,
    });

    // Advance past N7 Paper Judge spawn tick (t=90 ticks = 1.5s) while building 3 stakes around arena center
    for (let t = 0; t < 110; t++) {
      const angle = t * 0.06;
      sim.step({
        moveX: Math.cos(angle),
        moveY: Math.sin(angle),
        dash: t === 10 || t === 55 || t === 95,
      });
    }
    expect(sim.getFormationNodes()).toHaveLength(3);

    // Move Paper Judge Boss inside the triangle centroid to test combined main-spell + detonation damage
    const boss = sim.getSnapshot().enemies.find((e) => e.isBoss);
    expect(boss).toBeDefined();
    const nodes = sim.getFormationNodes();
    const cx = (nodes[0]!.x + nodes[1]!.x + nodes[2]!.x) / 3;
    const cy = (nodes[0]!.y + nodes[1]!.y + nodes[2]!.y) / 3;
    (boss as { x: number; y: number }).x = cx;
    (boss as { x: number; y: number }).y = cy;

    const hpBefore = boss!.hp;
    const singleCastCap = Math.floor(boss!.maxHp * 0.35);
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });

    // Combined main spell + 3-node detonation MUST respect the single 35% Boss cap!
    const totalDealt = hpBefore - boss!.hp;
    expect(totalDealt).toBeGreaterThan(0);
    expect(totalDealt).toBeLessThanOrEqual(singleCastCap);

    // formationKeepNodes: 1 retains newest 1 stake with refreshed 13s TTL!
    expect(sim.getFormationNodes()).toHaveLength(1);
    expect(sim.getFormationNodes()[0]!.ttl).toBeCloseTo(DEFAULT_FORMATION_CONFIG.nodeTtlSec, 1);
  });

  it('integrates real CardEngine + 3 companion wicks (live preview, formation_detonated stack gain, Gambler exclusion, Replay round-trip)', async () => {
    const { parseReplay, serializeReplay } = await import('../src/sim/core/replay');
    const { EXCLUSIVE_WICKS } = await import('../src/data/wicks');

    // 1) Real CardEngine + all 3 exclusive companion wicks on formation_master
    const sim = new CombatSim({
      seed: 'form-full-wicks-e2e',
      walkerId: 'formation_master',
      startingWicks: [
        { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
        { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
        { id: 'wick_bagua_lantern', sect: 'misc', stacks: 0 },
      ],
      startingDeck: [
        { id: 'f1', element: 'frost', rank: 6, seal: 'none' },
        { id: 'f2', element: 'frost', rank: 6, seal: 'none' },
        { id: 'f3', element: 'ember', rank: 9, seal: 'none' },
        { id: 'f4', element: 'thunder', rank: 3, seal: 'none' },
        { id: 'f5', element: 'shadow', rank: 8, seal: 'none' },
        { id: 'f6', element: 'frost', rank: 4, seal: 'none' },
      ],
      startingWeapons: [],
      openingDrawCount: 6,
    });

    const findPair = () => {
      const h = sim.getSnapshot().cards.hand;
      const idxs: number[] = [];
      for (let i = 0; i < h.length; i++) if (h[i]!.rank === 6) idxs.push(i);
      return idxs;
    };

    // Preview with 0 nodes -> baseline pair score
    const pair0 = findPair();
    expect(pair0).toHaveLength(2);
    const preview0 = sim.previewCast(pair0);
    expect(preview0).not.toBeNull();

    // Build 3-node 三才墨阵 and place 3 enemies inside centroid
    sim.step({ moveX: 1, moveY: 0, dash: true });
    for (let t = 0; t < 80; t++) sim.step({ moveX: 1, moveY: 0, dash: false });
    for (let t = 0; t < 80; t++) sim.step({ moveX: 0, moveY: 1, dash: false });
    if (sim.getFormationNodes().length < 3) {
      sim.step({ moveX: -1, moveY: 0, dash: true });
    }
    expect(sim.getFormationNodes()).toHaveLength(3);

    const nodes = sim.getFormationNodes();
    const cx = (nodes[0]!.x + nodes[1]!.x + nodes[2]!.x) / 3;
    const cy = (nodes[0]!.y + nodes[1]!.y + nodes[2]!.y) / 3;
    sim.spawnEnemy('inkstone_golem', cx - 10, cy, { hpMult: 10 });
    sim.spawnEnemy('inkstone_golem', cx + 10, cy, { hpMult: 10 });
    sim.spawnEnemy('inkstone_golem', cx, cy + 10, { hpMult: 10 });
    expect(sim.getFormationEnemyCount()).toBeGreaterThanOrEqual(3);

    // Live preview with 3 nodes & 3 enemies MUST include 落子灯 + 三才阵芯 bonus!
    const pair3 = findPair();
    const preview3 = sim.previewCast(pair3);
    expect(preview3).not.toBeNull();
    expect(preview3!.finalScore).toBeGreaterThan(preview0!.finalScore);
    expect(preview3!.steps.some((s) => s.sourceId === 'wick_array_stake')).toBe(true);
    expect(preview3!.steps.some((s) => s.sourceId === 'wick_trigram_core')).toBe(true);
    expect(preview3!.spellModifiers?.formationKeepNodes).toBe(1);
    expect(preview3!.spellModifiers?.formationDetonateBonusMult).toBeCloseTo(0.18, 5);

    // Drain prior events, then cast made hand -> emits formation_detonated, stacks 八卦走马灯 to 1, keeps newest 1 stake!
    sim.events.drain();
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: pair3 });
    const evs = sim.events.drain();
    const detEv = evs.find((e) => e.type === 'formation_detonated');
    expect(detEv).toBeDefined();
    if (detEv && detEv.type === 'formation_detonated') {
      expect(detEv.nodeCount).toBe(3);
      expect(detEv.enemiesHit).toBeGreaterThanOrEqual(3);
    }
    // 八卦走马灯 gained +1 stack via CardEngine.onCombatEvent and kept newest 1 stake!
    const bagua = sim.getSnapshot().wicks.find((w) => w.id === 'wick_bagua_lantern');
    expect(bagua?.stacks).toBe(1);
    expect(sim.getFormationNodes()).toHaveLength(1);

    // 2) Gambler temporary wick pool NEVER rolls any formation_master-exclusive wick
    const exclusiveIds = new Set(EXCLUSIVE_WICKS.map((w) => w.id));
    for (let s = 0; s < 40; s++) {
      const gSim = new CombatSim({ seed: `gambler-excl-${s}`, walkerId: 'gambler' });
      for (const w of gSim.getSnapshot().wicks) {
        expect(exclusiveIds.has(w.id)).toBe(false);
      }
    }

    // 3) Replay JSON validates & round-trips walkerId: 'formation_master' cleanly
    const json = serializeReplay({
      version: 1,
      seed: 'replay-formation-test',
      walkerId: 'formation_master',
      totalTicks: 1,
      entries: [{ tick: 1, moveX: 1, moveY: 0, dash: true }],
    });
    const parsed = parseReplay(json);
    expect(parsed.walkerId).toBe('formation_master');
  });
});
