import type { ApiManagementStore } from "./store";
import type { CircuitState, ErrorClass } from "./types";

export type BreakerConfig = {
  failureThreshold: number;
  cooldownMs: number;
  halfOpenMaxProbes: number;
};

export const DEFAULT_BREAKER: BreakerConfig = {
  failureThreshold: 5,
  cooldownMs: 60_000,
  halfOpenMaxProbes: 1,
};

type BreakerMemory = {
  state: CircuitState;
  failures: number;
  openedAtMs: number;
  halfOpenProbes: number;
};

const memory = new Map<string, BreakerMemory>();

function scopeKey(scope: string): string {
  return `circuit:${scope}`;
}

export function resetCircuitBreakersForTests(): void {
  memory.clear();
}

export function getCircuitState(scope: string, nowMs: number, config = DEFAULT_BREAKER): CircuitState {
  const cur = memory.get(scopeKey(scope));
  if (!cur) return "closed";
  if (cur.state === "open" && nowMs - cur.openedAtMs >= config.cooldownMs) {
    cur.state = "half_open";
    cur.halfOpenProbes = 0;
  }
  return cur.state;
}

export function allowRequest(scope: string, nowMs: number, config = DEFAULT_BREAKER): boolean {
  const state = getCircuitState(scope, nowMs, config);
  if (state === "closed") return true;
  if (state === "open") return false;
  const cur = memory.get(scopeKey(scope))!;
  if (cur.halfOpenProbes >= config.halfOpenMaxProbes) return false;
  cur.halfOpenProbes += 1;
  return true;
}

/** Count provider-level failures — not every 4xx. */
export function recordOutcome(
  scope: string,
  ok: boolean,
  errorClass: ErrorClass | undefined,
  nowMs: number,
  config = DEFAULT_BREAKER,
): CircuitState {
  const key = scopeKey(scope);
  let cur = memory.get(key);
  if (!cur) {
    cur = { state: "closed", failures: 0, openedAtMs: 0, halfOpenProbes: 0 };
    memory.set(key, cur);
  }

  if (ok) {
    cur.state = "closed";
    cur.failures = 0;
    cur.halfOpenProbes = 0;
    return cur.state;
  }

  const countsAsFailure =
    errorClass === "unavailable" ||
    errorClass === "timeout" ||
    errorClass === "network" ||
    errorClass === "provider_error" ||
    errorClass === "rate_limited";

  if (!countsAsFailure) {
    return cur.state;
  }

  if (cur.state === "half_open") {
    cur.state = "open";
    cur.openedAtMs = nowMs;
    cur.failures = config.failureThreshold;
    return cur.state;
  }

  cur.failures += 1;
  if (cur.failures >= config.failureThreshold) {
    cur.state = "open";
    cur.openedAtMs = nowMs;
  }
  return cur.state;
}

/** Optional coordination lock so only one worker probes half-open. */
export async function tryAcquireRecoveryProbe(
  store: ApiManagementStore,
  scope: string,
  owner: string,
  nowMs: number,
  ttlMs: number,
): Promise<boolean> {
  return store.tryAcquireLock(`circuit:probe:${scope}`, owner, nowMs + ttlMs, nowMs);
}
