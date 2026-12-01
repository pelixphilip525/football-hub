import type { Clock, ErrorClass } from "./types";
import { systemClock } from "./clock";

export type RetryPolicy = {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
};

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 3,
  baseDelayMs: 200,
  maxDelayMs: 10_000,
  jitterRatio: 0.2,
};

const RETRYABLE: Set<ErrorClass> = new Set([
  "rate_limited",
  "unavailable",
  "timeout",
  "network",
  "provider_error",
]);

export function shouldRetry(
  errorClass: ErrorClass,
  attempt: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): boolean {
  if (attempt >= policy.maxRetries) return false;
  return RETRYABLE.has(errorClass);
}

export function computeBackoffMs(
  attempt: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
  rng: () => number = Math.random,
): number {
  const exp = Math.min(
    policy.maxDelayMs,
    policy.baseDelayMs * 2 ** Math.max(0, attempt),
  );
  const jitter = exp * policy.jitterRatio * (rng() * 2 - 1);
  return Math.max(0, Math.floor(exp + jitter));
}

export async function waitForRetry(
  delayMs: number,
  clock: Clock = systemClock,
): Promise<void> {
  await clock.sleep(delayMs);
}
