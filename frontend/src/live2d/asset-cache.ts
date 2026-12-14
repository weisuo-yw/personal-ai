/**
 * Page-lifetime cache of downloaded / decoded model files (model3 + exp3 + physics3 JSON, moc3 bytes, decoded
 * textures), keyed by URL. Closing and reopening a drawer then re-uses the same bytes and bitmaps instead of
 * downloading and decoding ~5 MB again. In-flight loads are shared, failures are not cached (a retry refetches),
 * and the least recently used entries are dropped past `maxBytes` / `maxEntries`.
 *
 * Eviction only forgets an entry: a model that is still alive keeps its own references (cached textures are never
 * closed by their handles, the GC frees them once nobody holds them).
 */

export interface AssetCacheStats {
  entries: number;
  bytes: number;
  hits: number;
  misses: number;
}

interface Entry {
  promise: Promise<unknown>;
  bytes: number;
  settled: boolean;
}

export const DEFAULT_ASSET_CACHE_BYTES = 96 * 1024 * 1024;
export const DEFAULT_ASSET_CACHE_ENTRIES = 64;

export class AssetCache {
  private readonly map = new Map<string, Entry>();
  private total = 0;
  private hits = 0;
  private misses = 0;

  constructor(
    readonly maxBytes = DEFAULT_ASSET_CACHE_BYTES,
    readonly maxEntries = DEFAULT_ASSET_CACHE_ENTRIES,
  ) {}

  /** Cached value for `key`, or the result of `load` (which also reports the value's approximate size). */
  get<T>(key: string, load: () => Promise<{ value: T; bytes: number }>): Promise<T> {
    const hit = this.map.get(key);
    if (hit) {
      this.hits++;
      this.map.delete(key); // re-insert = most recently used
      this.map.set(key, hit);
      return hit.promise as Promise<T>;
    }
    this.misses++;
    const entry: Entry = { promise: Promise.resolve(), bytes: 0, settled: false };
    const promise = (async () => {
      try {
        const { value, bytes } = await load();
        if (this.map.get(key) === entry) {
          entry.bytes = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
          entry.settled = true;
          this.total += entry.bytes;
          this.evict(key);
        }
        return value;
      } catch (e) {
        if (this.map.get(key) === entry) this.map.delete(key);
        throw e;
      }
    })();
    entry.promise = promise;
    this.map.set(key, entry);
    return promise;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  delete(key: string): void {
    const e = this.map.get(key);
    if (!e) return;
    this.map.delete(key);
    this.total -= e.bytes;
  }

  clear(): void {
    this.map.clear();
    this.total = 0;
  }

  stats(): AssetCacheStats {
    return { entries: this.map.size, bytes: this.total, hits: this.hits, misses: this.misses };
  }

  /** drop the oldest settled entries (never the one just stored) until both limits hold */
  private evict(keep: string): void {
    for (const [k, e] of this.map) {
      if (this.total <= this.maxBytes && this.map.size <= this.maxEntries) return;
      if (k === keep || !e.settled) continue;
      this.map.delete(k);
      this.total -= e.bytes;
    }
  }
}

/** Approximate memory of a decoded texture (RGBA8). */
export function imageBytes(img: unknown): number {
  const o = img as { width?: unknown; height?: unknown } | null;
  const w = typeof o?.width === 'number' ? o.width : 0;
  const h = typeof o?.height === 'number' ? o.height : 0;
  return Math.max(1, w * h * 4);
}
