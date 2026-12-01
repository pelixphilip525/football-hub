/**
 * Single-flight deduplication.
 * Local: in-process promise map (guaranteed within one instance).
 * Distributed: optional distributed_locks (best-effort across workers; not a full RPC).
 */

import type { ApiManagementStore } from "./store";

type InFlight<T> = {
  promise: Promise<T>;
  startedAtMs: number;
};

export type SingleFlight = {
  run<T>(key: string, fn: () => Promise<T>): Promise<{ value: T; shared: boolean }>;
  size(): number;
  clear(): void;
};

export function createLocalSingleFlight(opts?: {
  maxEntries?: number;
}): SingleFlight {
  const maxEntries = opts?.maxEntries ?? 512;
  const map = new Map<string, InFlight<unknown>>();

  return {
    async run<T>(key: string, fn: () => Promise<T>) {
      const existing = map.get(key) as InFlight<T> | undefined;
      if (existing) {
        const value = await existing.promise;
        return { value, shared: true };
      }
      if (map.size >= maxEntries) {
        // Drop oldest
        const first = map.keys().next().value as string | undefined;
        if (first) map.delete(first);
      }
      const promise = fn().finally(() => {
        map.delete(key);
      });
      map.set(key, { promise, startedAtMs: Date.now() });
      const value = await promise;
      return { value, shared: false };
    },
    size: () => map.size,
    clear: () => map.clear(),
  };
}

export async function tryDistributedDedupeLock(
  store: ApiManagementStore,
  key: string,
  owner: string,
  nowMs: number,
  ttlMs: number,
): Promise<boolean> {
  return store.tryAcquireLock(`dedupe:${key}`, owner, nowMs + ttlMs, nowMs);
}
