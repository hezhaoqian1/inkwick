import type { SimEvent } from '../contracts';

export type SimEventListener<T extends SimEvent = SimEvent> = (event: T) => void;

/**
 * Deterministic synchronous event bus for simulation and presentation layers.
 * - Re-entrant emit() calls are queued and dispatched strictly in FIFO causal order.
 * - Listener collections use copy-on-write flat arrays so hot-loop dispatch allocates zero
 *   memory and mid-emit subscribe/unsubscribe cannot corrupt iteration.
 * - Also maintains a per-frame buffer drained by render/audio/UI.
 */
export class SimEventBus {
  private readonly listenerSets = new Map<SimEvent['type'] | '*', Set<SimEventListener>>();
  private readonly listenerArrays = new Map<SimEvent['type'] | '*', readonly SimEventListener[]>();
  private readonly frameQueue: SimEvent[] = [];
  private readonly dispatchQueue: SimEvent[] = [];
  private dispatching = false;
  private readonly maxQueuedEvents: number;
  private readonly maxDispatchPerCycle: number;

  constructor(maxQueuedEvents = 4096, maxDispatchPerCycle = 1024) {
    this.maxQueuedEvents = maxQueuedEvents;
    this.maxDispatchPerCycle = maxDispatchPerCycle;
  }

  on<K extends SimEvent['type']>(
    type: K,
    listener: SimEventListener<Extract<SimEvent, { type: K }>>,
  ): () => void {
    return this.addListener(type, listener as SimEventListener);
  }

  onAny(listener: SimEventListener): () => void {
    return this.addListener('*', listener);
  }

  emit(event: SimEvent): void {
    // Zero-listener fast path (common 60Hz sim path when consumers poll via drain()):
    // skips dispatchQueue churn, try/finally frame, and 2 Map lookups per event.
    if (
      this.listenerArrays.size === 0 &&
      !this.dispatching &&
      this.maxDispatchPerCycle > 0
    ) {
      if (this.frameQueue.length < this.maxQueuedEvents) {
        this.frameQueue.push(event);
      }
      return;
    }

    this.dispatchQueue.push(event);
    if (this.dispatching) {
      return;
    }

    this.dispatching = true;
    let processed = 0;
    try {
      let head = 0;
      while (head < this.dispatchQueue.length) {
        if (processed >= this.maxDispatchPerCycle) {
          throw new Error(
            `SimEventBus exceeded maxDispatchPerCycle (${this.maxDispatchPerCycle}); possible infinite event loop`,
          );
        }
        const current = this.dispatchQueue[head++];
        processed += 1;

        if (this.frameQueue.length < this.maxQueuedEvents) {
          this.frameQueue.push(current);
        }

        const typedArr = this.listenerArrays.get(current.type);
        if (typedArr) {
          for (let i = 0; i < typedArr.length; i++) {
            typedArr[i](current);
          }
        }
        const anyArr = this.listenerArrays.get('*');
        if (anyArr) {
          for (let i = 0; i < anyArr.length; i++) {
            anyArr[i](current);
          }
        }
      }
    } finally {
      this.dispatchQueue.length = 0;
      this.dispatching = false;
    }
  }

  /** Drain all events emitted since last drain (for render/audio/UI polling). */
  drain(): SimEvent[] {
    if (this.frameQueue.length === 0) return [];
    const copy = this.frameQueue.slice();
    this.frameQueue.length = 0;
    return copy;
  }

  /** Clear the buffered frame queue without removing registered listeners. */
  clear(): void {
    this.frameQueue.length = 0;
  }

  /** Remove all registered listeners and clear the buffered frame queue. */
  removeAllListeners(): void {
    this.listenerSets.clear();
    this.listenerArrays.clear();
    this.frameQueue.length = 0;
  }

  private addListener(key: SimEvent['type'] | '*', listener: SimEventListener): () => void {
    let set = this.listenerSets.get(key);
    if (!set) {
      set = new Set();
      this.listenerSets.set(key, set);
    }
    if (!set.has(listener)) {
      set.add(listener);
      this.listenerArrays.set(key, Array.from(set));
    }
    return () => {
      const existing = this.listenerSets.get(key);
      if (existing && existing.delete(listener)) {
        if (existing.size === 0) {
          this.listenerSets.delete(key);
          this.listenerArrays.delete(key);
        } else {
          this.listenerArrays.set(key, Array.from(existing));
        }
      }
    };
  }
}
