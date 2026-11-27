export interface SpatialItem {
  readonly id: number;
  x: number;
  y: number;
  radius: number;
}

/**
 * Lightweight zero-churn uniform grid spatial hash for O(1) neighbor queries.
 * Designed for 500+ enemies and 300+ projectiles at 60Hz with minimal GC pressure.
 *
 * Each item is inserted into its center cell only (so queries never produce duplicate
 * entries), and queries expand cell bounds by the maximum inserted item radius.
 */
export class SpatialHash<T extends SpatialItem> {
  readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<number, T[]>();
  private readonly activeBuckets: T[][] = [];
  private maxItemRadius = 0;

  constructor(cellSize = 96) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  private packKey(cx: number, cy: number): number {
    return ((cx + 32768) << 16) | ((cy + 32768) & 0xffff);
  }

  /** Clear all occupied cells while retaining bucket arrays for zero-allocation reuse. */
  clear(): void {
    const active = this.activeBuckets;
    for (let i = 0; i < active.length; i++) {
      active[i].length = 0;
    }
    active.length = 0;
    this.maxItemRadius = 0;
  }

  insert(item: T): void {
    const cx = Math.floor(item.x * this.invCellSize);
    const cy = Math.floor(item.y * this.invCellSize);
    const key = this.packKey(cx, cy);

    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    if (bucket.length === 0) {
      this.activeBuckets.push(bucket);
    }
    bucket.push(item);

    if (item.radius > this.maxItemRadius) {
      this.maxItemRadius = item.radius;
    }
  }

  /**
   * Populate `out` with all items whose distance to (x, y) is within `radius`
   * (or `radius + item.radius` when `includeItemRadius` is true).
   * Reuses `out` to avoid per-query allocations.
   */
  queryCircle(
    x: number,
    y: number,
    radius: number,
    out: T[] = [],
    includeItemRadius = true,
  ): T[] {
    out.length = 0;
    const pad = includeItemRadius ? this.maxItemRadius : 0;
    const searchR = radius + pad;

    const minCx = Math.floor((x - searchR) * this.invCellSize);
    const maxCx = Math.floor((x + searchR) * this.invCellSize);
    const minCy = Math.floor((y - searchR) * this.invCellSize);
    const maxCy = Math.floor((y + searchR) * this.invCellSize);

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.cells.get(this.packKey(cx, cy));
        if (!bucket || bucket.length === 0) continue;

        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const dx = item.x - x;
          const dy = item.y - y;
          const r = includeItemRadius ? radius + item.radius : radius;
          if (dx * dx + dy * dy <= r * r) {
            out.push(item);
          }
        }
      }
    }
    return out;
  }

  /**
   * Find the nearest item within `maxRadius` (plus item radius if `includeItemRadius` is true).
   * Zero allocations; deterministic tie-breaking by lowest `item.id`.
   */
  queryNearest(
    x: number,
    y: number,
    maxRadius: number,
    includeItemRadius = true,
    predicate?: (item: T) => boolean,
  ): T | null {
    const pad = includeItemRadius ? this.maxItemRadius : 0;
    const searchR = maxRadius + pad;

    const minCx = Math.floor((x - searchR) * this.invCellSize);
    const maxCx = Math.floor((x + searchR) * this.invCellSize);
    const minCy = Math.floor((y - searchR) * this.invCellSize);
    const maxCy = Math.floor((y + searchR) * this.invCellSize);

    let best: T | null = null;
    let bestDistSq = Infinity;

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.cells.get(this.packKey(cx, cy));
        if (!bucket || bucket.length === 0) continue;

        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (predicate && !predicate(item)) continue;

          const dx = item.x - x;
          const dy = item.y - y;
          const distSq = dx * dx + dy * dy;
          const limit = includeItemRadius ? maxRadius + item.radius : maxRadius;
          if (distSq > limit * limit) continue;

          if (
            distSq < bestDistSq ||
            (distSq === bestDistSq && best !== null && item.id < best.id)
          ) {
            bestDistSq = distSq;
            best = item;
          }
        }
      }
    }
    return best;
  }
}
