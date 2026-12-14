export interface PoolTarget {
  dispose(): void;
}

export interface RenderTargetLease<T extends PoolTarget> {
  readonly owner: string;
  readonly size: number;
  readonly target: T;
}

export interface PoolStats {
  created: number;
  disposed: number;
  inUse: number;
  free: number;
  peak: number;
}

/**
 * Pool of offscreen render targets. A target is created lazily, handed to one owner at a time, and goes
 * back to the free list on release so the next character reuses the same GPU allocation (no per-character
 * churn). `trim()` / `dispose()` free the GPU memory; `stats()` makes leaks observable in tests.
 */
export class RenderTargetPool<T extends PoolTarget> {
  private readonly leases = new Map<string, { lease: RenderTargetLease<T> }>();
  private free: Array<{ size: number; target: T }> = [];
  private created = 0;
  private disposed = 0;
  private peak = 0;
  private closed = false;

  constructor(
    private readonly factory: (size: number) => T,
    private maxTargets = 5,
  ) {}

  setMaxTargets(n: number): void {
    this.maxTargets = Math.max(1, n);
  }

  /** null when the pool is at its cap (the caller falls back to the sprite) */
  acquire(owner: string, size: number): RenderTargetLease<T> | null {
    if (this.closed) return null;
    const held = this.leases.get(owner);
    if (held && held.lease.size === size) return held.lease;
    if (held) this.release(held.lease);

    let target: T | undefined;
    const idx = this.free.findIndex((f) => f.size === size);
    if (idx >= 0) {
      target = this.free.splice(idx, 1)[0].target;
    } else {
      if (this.leases.size >= this.maxTargets) return null;
      // Make room by dropping a free target of another size rather than growing the footprint
      const stale = this.free.shift();
      if (stale) this.destroy(stale.target);
      target = this.factory(size);
      this.created++;
    }
    const lease: RenderTargetLease<T> = { owner, size, target };
    this.leases.set(owner, { lease });
    this.peak = Math.max(this.peak, this.leases.size);
    return lease;
  }

  release(lease: RenderTargetLease<T>): void {
    const held = this.leases.get(lease.owner);
    if (!held || held.lease !== lease) return;
    this.leases.delete(lease.owner);
    if (this.closed) this.destroy(lease.target);
    else this.free.push({ size: lease.size, target: lease.target });
  }

  /** Frees every unleased target (call when the scene goes idle / hidden). */
  trim(): void {
    for (const f of this.free) this.destroy(f.target);
    this.free = [];
  }

  dispose(): void {
    this.closed = true;
    this.trim();
    for (const { lease } of this.leases.values()) this.destroy(lease.target);
    this.leases.clear();
  }

  stats(): PoolStats {
    return { created: this.created, disposed: this.disposed, inUse: this.leases.size, free: this.free.length, peak: this.peak };
  }

  private destroy(t: T): void {
    this.disposed++;
    try {
      t.dispose();
    } catch {
      // already gone with its context
    }
  }
}
