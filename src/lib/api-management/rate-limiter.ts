import { systemClock } from "./clock";
import { minuteWindowStartMs } from "./quota-manager";
import type { ApiManagementStore } from "./store";
import type { Clock, QuotaGroup } from "./types";

export type RateLimitCheck = {
  allowed: boolean;
  windowStartMs: number;
  retryAfterMs?: number;
};

/**
 * Soft pre-check for minute windows. Authoritative enforcement is tryReserveMinute.
 */
export async function checkMinuteRateLimit(
  store: ApiManagementStore,
  group: QuotaGroup,
  clock: Clock = systemClock,
): Promise<RateLimitCheck> {
  const windowSeconds = 60;
  const windowStartMs = minuteWindowStartMs(clock, windowSeconds);
  if (group.minuteLimit == null) {
    return { allowed: true, windowStartMs };
  }
  // Probe without increment by reading via a zero-unit reserve attempt is not available;
  // callers rely on reserveQuota for enforcement. This helper computes retry hint.
  const now = clock.now().getTime();
  const windowEnd = windowStartMs + windowSeconds * 1000;
  return {
    allowed: true,
    windowStartMs,
    retryAfterMs: Math.max(0, windowEnd - now),
  };
}

export function retryAfterFromRateLimit(
  clock: Clock = systemClock,
  windowSeconds = 60,
): number {
  const start = minuteWindowStartMs(clock, windowSeconds);
  const end = start + windowSeconds * 1000;
  return Math.max(0, end - clock.now().getTime());
}
