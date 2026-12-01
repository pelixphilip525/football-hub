export type UsageCounters = {
  requests: number;
  successes: number;
  failures: number;
  rateLimited: number;
  cacheHits: number;
  cacheMisses: number;
  retries: number;
  totalLatencyMs: number;
};

export type UsageTracker = {
  record(input: {
    provider: string;
    operation: string;
    ok: boolean;
    rateLimited?: boolean;
    cacheHit?: boolean;
    retries?: number;
    latencyMs?: number;
  }): void;
  snapshot(provider?: string): Record<string, UsageCounters>;
  reset(): void;
};

function empty(): UsageCounters {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    rateLimited: 0,
    cacheHits: 0,
    cacheMisses: 0,
    retries: 0,
    totalLatencyMs: 0,
  };
}

/** Compact in-memory aggregates — not an unbounded per-request log. */
export function createUsageTracker(): UsageTracker {
  const byKey = new Map<string, UsageCounters>();

  return {
    record(input) {
      const key = `${input.provider}::${input.operation}`;
      const cur = byKey.get(key) ?? empty();
      cur.requests += 1;
      if (input.ok) cur.successes += 1;
      else cur.failures += 1;
      if (input.rateLimited) cur.rateLimited += 1;
      if (input.cacheHit) cur.cacheHits += 1;
      else if (input.cacheHit === false) cur.cacheMisses += 1;
      cur.retries += input.retries ?? 0;
      cur.totalLatencyMs += input.latencyMs ?? 0;
      byKey.set(key, cur);
    },
    snapshot(provider) {
      const out: Record<string, UsageCounters> = {};
      for (const [k, v] of byKey) {
        if (provider && !k.startsWith(`${provider}::`)) continue;
        out[k] = { ...v };
      }
      return out;
    },
    reset() {
      byKey.clear();
    },
  };
}
