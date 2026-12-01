/**
 * Process-local LRU response cache.
 * NOT distributed — each app instance has its own memory.
 * Do not claim cross-worker cache coherence.
 */

export type CacheEntry<T = unknown> = {
  value: T;
  expiresAtMs: number;
  sizeBytes: number;
};

export type CacheStats = {
  hits: number;
  misses: number;
  evictions: number;
  entries: number;
  approxBytes: number;
};

export type ResponseCache = {
  get<T>(key: string, nowMs: number): T | undefined;
  set<T>(key: string, value: T, ttlMs: number, nowMs: number, sizeBytes?: number): void;
  invalidate(key: string): void;
  clear(): void;
  stats(): CacheStats;
};

export function createMemoryResponseCache(opts?: {
  maxEntries?: number;
  maxBytes?: number;
}): ResponseCache {
  const maxEntries = opts?.maxEntries ?? 256;
  const maxBytes = opts?.maxBytes ?? 2_000_000;
  const map = new Map<string, CacheEntry>();
  let hits = 0;
  let misses = 0;
  let evictions = 0;
  let approxBytes = 0;

  function touch(key: string, entry: CacheEntry) {
    map.delete(key);
    map.set(key, entry);
  }

  function evictIfNeeded() {
    while (
      (map.size > maxEntries || approxBytes > maxBytes) &&
      map.size > 0
    ) {
      const oldest = map.keys().next().value as string;
      const entry = map.get(oldest);
      map.delete(oldest);
      if (entry) {
        approxBytes -= entry.sizeBytes;
        evictions += 1;
      }
    }
  }

  return {
    get<T>(key: string, nowMs: number) {
      const entry = map.get(key);
      if (!entry) {
        misses += 1;
        return undefined;
      }
      if (entry.expiresAtMs <= nowMs) {
        map.delete(key);
        approxBytes -= entry.sizeBytes;
        misses += 1;
        return undefined;
      }
      touch(key, entry);
      hits += 1;
      return entry.value as T;
    },
    set<T>(key: string, value: T, ttlMs: number, nowMs: number, sizeBytes = 512) {
      const prev = map.get(key);
      if (prev) approxBytes -= prev.sizeBytes;
      const entry: CacheEntry<T> = {
        value,
        expiresAtMs: nowMs + Math.max(0, ttlMs),
        sizeBytes: Math.max(1, sizeBytes),
      };
      map.set(key, entry as CacheEntry);
      approxBytes += entry.sizeBytes;
      evictIfNeeded();
    },
    invalidate(key: string) {
      const prev = map.get(key);
      if (prev) {
        approxBytes -= prev.sizeBytes;
        map.delete(key);
      }
    },
    clear() {
      map.clear();
      approxBytes = 0;
    },
    stats() {
      return {
        hits,
        misses,
        evictions,
        entries: map.size,
        approxBytes,
      };
    },
  };
}
