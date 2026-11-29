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
 * Normal-sized items are inserted into their center cell only (so queries never produce
 * duplicate entries), while large items (`radius > cellSize * 0.42`, e.g. 56px Bosses)
 * are stored in a small deterministic `largeItems` list so `maxItemRadius` for normal grid
 * queries stays tightly bounded without expanding cell traversal across the arena.
 */
export class SpatialHash<T extends SpatialItem> {
  readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly largeRadiusThreshold: number;
  private readonly cells = new Map<number, T[]>();
  private readonly activeBuckets: T[][] = [];
  private readonly largeItems: T[] = [];
  private maxItemRadius = 0;
  private minOccupiedCx = Infinity;
  private maxOccupiedCx = -Infinity;
  private minOccupiedCy = Infinity;
  private maxOccupiedCy = -Infinity;

  constructor(cellSize = 96) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.largeRadiusThreshold = cellSize * 0.42;
  }

  private packKey(cx: number, cy: number): number {
    return ((cx + 32768) << 16) | ((cy + 32768) & 0xffff);
  }

  /** Clear all occupied cells while retaining bucket arrays for zero-allocation reuse. */
  clear(): void {
    const active = this.activeBuckets;
    if (active.length > 0) {
      for (let i = 0; i < active.length; i++) {
        active[i].length = 0;
      }
      active.length = 0;
    }
    if (this.largeItems.length > 0) {
      this.largeItems.length = 0;
    }
    this.maxItemRadius = 0;
    this.minOccupiedCx = Infinity;
    this.maxOccupiedCx = -Infinity;
    this.minOccupiedCy = Infinity;
    this.maxOccupiedCy = -Infinity;
  }

  insert(item: T): void {
    if (item.radius > this.largeRadiusThreshold) {
      this.largeItems.push(item);
      return;
    }

    const cx = Math.floor(item.x * this.invCellSize);
    const cy = Math.floor(item.y * this.invCellSize);
    if (cx < this.minOccupiedCx) this.minOccupiedCx = cx;
    if (cx > this.maxOccupiedCx) this.maxOccupiedCx = cx;
    if (cy < this.minOccupiedCy) this.minOccupiedCy = cy;
    if (cy > this.maxOccupiedCy) this.maxOccupiedCy = cy;

    const key = this.packKey(cx, cy);

    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [item];
      this.cells.set(key, bucket);
      this.activeBuckets.push(bucket);
    } else {
      if (bucket.length === 0) {
        this.activeBuckets.push(bucket);
      }
      bucket.push(item);
    }

    if (item.radius > this.maxItemRadius) {
      this.maxItemRadius = item.radius;
    }
  }

  /**
   * Populate `out` with all items whose distance to (x, y) is within `radius`
   * (or `radius + item.radius` when `includeItemRadius` is true).
   * Reuses `out` to avoid per-query allocations; traversal order is 100% deterministic.
   */
  queryCircle(
    x: number,
    y: number,
    radius: number,
    out: T[] = [],
    includeItemRadius = true,
  ): T[] {
    out.length = 0;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Number.isNaN(radius)) {
      return out;
    }
    const hasBuckets = this.activeBuckets.length > 0;
    const large = this.largeItems;
    if ((!hasBuckets && large.length === 0) || (!includeItemRadius && radius < 0)) {
      return out;
    }
    const fixedRSq = includeItemRadius ? 0 : radius * radius;
    const searchR = includeItemRadius ? radius + this.maxItemRadius : radius;

    if (hasBuckets && searchR >= 0) {
      const rawMinCx = Math.floor((x - searchR) * this.invCellSize);
      const rawMaxCx = Math.floor((x + searchR) * this.invCellSize);
      const rawMinCy = Math.floor((y - searchR) * this.invCellSize);
      const rawMaxCy = Math.floor((y + searchR) * this.invCellSize);

      const minCx = rawMinCx > this.minOccupiedCx ? rawMinCx : this.minOccupiedCx;
      const maxCx = rawMaxCx < this.maxOccupiedCx ? rawMaxCx : this.maxOccupiedCx;
      const minCy = rawMinCy > this.minOccupiedCy ? rawMinCy : this.minOccupiedCy;
      const maxCy = rawMaxCy < this.maxOccupiedCy ? rawMaxCy : this.maxOccupiedCy;

      if (minCx <= maxCx && minCy <= maxCy) {
        const cellSpan = (maxCx - minCx + 1) * (maxCy - minCy + 1);
        const active = this.activeBuckets;
        if (cellSpan > active.length * 2) {
          for (let b = 0; b < active.length; b++) {
            const bucket = active[b];
            if (includeItemRadius) {
              for (let i = 0; i < bucket.length; i++) {
                const item = bucket[i];
                const r = radius + item.radius;
                if (r < 0) continue;
                const dx = item.x - x;
                const dy = item.y - y;
                if (dx * dx + dy * dy <= r * r) {
                  out.push(item);
                }
              }
            } else {
              for (let i = 0; i < bucket.length; i++) {
                const item = bucket[i];
                const dx = item.x - x;
                const dy = item.y - y;
                if (dx * dx + dy * dy <= fixedRSq) {
                  out.push(item);
                }
              }
            }
          }
        } else {
          for (let cy = minCy; cy <= maxCy; cy++) {
            for (let cx = minCx; cx <= maxCx; cx++) {
              const bucket = this.cells.get(this.packKey(cx, cy));
              if (!bucket || bucket.length === 0) continue;

              if (includeItemRadius) {
                for (let i = 0; i < bucket.length; i++) {
                  const item = bucket[i];
                  const r = radius + item.radius;
                  if (r < 0) continue;
                  const dx = item.x - x;
                  const dy = item.y - y;
                  if (dx * dx + dy * dy <= r * r) {
                    out.push(item);
                  }
                }
              } else {
                for (let i = 0; i < bucket.length; i++) {
                  const item = bucket[i];
                  const dx = item.x - x;
                  const dy = item.y - y;
                  if (dx * dx + dy * dy <= fixedRSq) {
                    out.push(item);
                  }
                }
              }
            }
          }
        }
      }
    }

    if (large.length > 0) {
      if (includeItemRadius) {
        for (let i = 0; i < large.length; i++) {
          const item = large[i];
          const r = radius + item.radius;
          if (r < 0) continue;
          const dx = item.x - x;
          const dy = item.y - y;
          if (dx * dx + dy * dy <= r * r) {
            out.push(item);
          }
        }
      } else {
        for (let i = 0; i < large.length; i++) {
          const item = large[i];
          const dx = item.x - x;
          const dy = item.y - y;
          if (dx * dx + dy * dy <= fixedRSq) {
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
    if (!Number.isFinite(x) || !Number.isFinite(y) || Number.isNaN(maxRadius)) {
      return null;
    }
    const hasBuckets = this.activeBuckets.length > 0;
    const large = this.largeItems;
    if ((!hasBuckets && large.length === 0) || (!includeItemRadius && maxRadius < 0)) {
      return null;
    }
    const fixedLimitSq = includeItemRadius ? 0 : maxRadius * maxRadius;
    const searchR = includeItemRadius ? maxRadius + this.maxItemRadius : maxRadius;

    let best: T | null = null;
    let bestDistSq = Infinity;

    if (hasBuckets && searchR >= 0) {
      const rawMinCx = Math.floor((x - searchR) * this.invCellSize);
      const rawMaxCx = Math.floor((x + searchR) * this.invCellSize);
      const rawMinCy = Math.floor((y - searchR) * this.invCellSize);
      const rawMaxCy = Math.floor((y + searchR) * this.invCellSize);

      const minCx = rawMinCx > this.minOccupiedCx ? rawMinCx : this.minOccupiedCx;
      const maxCx = rawMaxCx < this.maxOccupiedCx ? rawMaxCx : this.maxOccupiedCx;
      const minCy = rawMinCy > this.minOccupiedCy ? rawMinCy : this.minOccupiedCy;
      const maxCy = rawMaxCy < this.maxOccupiedCy ? rawMaxCy : this.maxOccupiedCy;

      if (minCx <= maxCx && minCy <= maxCy) {
        const cellSpan = (maxCx - minCx + 1) * (maxCy - minCy + 1);
        const active = this.activeBuckets;
        if (cellSpan > active.length * 2) {
          for (let b = 0; b < active.length; b++) {
            const bucket = active[b];
            if (includeItemRadius) {
              for (let i = 0; i < bucket.length; i++) {
                const item = bucket[i];
                if (predicate && !predicate(item)) continue;
                const limit = maxRadius + item.radius;
                if (limit < 0) continue;
                const dx = item.x - x;
                const dy = item.y - y;
                const distSq = dx * dx + dy * dy;
                if (distSq > limit * limit) continue;

                if (
                  distSq < bestDistSq ||
                  (distSq === bestDistSq && best !== null && item.id < best.id)
                ) {
                  bestDistSq = distSq;
                  best = item;
                }
              }
            } else {
              for (let i = 0; i < bucket.length; i++) {
                const item = bucket[i];
                if (predicate && !predicate(item)) continue;
                const dx = item.x - x;
                const dy = item.y - y;
                const distSq = dx * dx + dy * dy;
                if (distSq > fixedLimitSq) continue;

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
        } else {
          for (let cy = minCy; cy <= maxCy; cy++) {
            for (let cx = minCx; cx <= maxCx; cx++) {
              const bucket = this.cells.get(this.packKey(cx, cy));
              if (!bucket || bucket.length === 0) continue;

              if (includeItemRadius) {
                for (let i = 0; i < bucket.length; i++) {
                  const item = bucket[i];
                  if (predicate && !predicate(item)) continue;
                  const limit = maxRadius + item.radius;
                  if (limit < 0) continue;
                  const dx = item.x - x;
                  const dy = item.y - y;
                  const distSq = dx * dx + dy * dy;
                  if (distSq > limit * limit) continue;

                  if (
                    distSq < bestDistSq ||
                    (distSq === bestDistSq && best !== null && item.id < best.id)
                  ) {
                    bestDistSq = distSq;
                    best = item;
                  }
                }
              } else {
                for (let i = 0; i < bucket.length; i++) {
                  const item = bucket[i];
                  if (predicate && !predicate(item)) continue;
                  const dx = item.x - x;
                  const dy = item.y - y;
                  const distSq = dx * dx + dy * dy;
                  if (distSq > fixedLimitSq) continue;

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
          }
        }
      }
    }

    if (large.length > 0) {
      if (includeItemRadius) {
        for (let i = 0; i < large.length; i++) {
          const item = large[i];
          if (predicate && !predicate(item)) continue;
          const limit = maxRadius + item.radius;
          if (limit < 0) continue;
          const dx = item.x - x;
          const dy = item.y - y;
          const distSq = dx * dx + dy * dy;
          if (distSq > limit * limit) continue;

          if (
            distSq < bestDistSq ||
            (distSq === bestDistSq && best !== null && item.id < best.id)
          ) {
            bestDistSq = distSq;
            best = item;
          }
        }
      } else {
        for (let i = 0; i < large.length; i++) {
          const item = large[i];
          if (predicate && !predicate(item)) continue;
          const dx = item.x - x;
          const dy = item.y - y;
          const distSq = dx * dx + dy * dy;
          if (distSq > fixedLimitSq) continue;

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
