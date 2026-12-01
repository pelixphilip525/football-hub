import type { Clock, QuotaGroup } from "./types";
import { systemClock } from "./clock";

/** Format usage date key in the group's reset timezone (date-only UTC fallback). */
export function usageDateKey(
  group: QuotaGroup,
  clock: Clock = systemClock,
): string {
  const d = clock.now();
  // Phase 4: use UTC calendar date; timezone-aware reset documented for later refinement.
  void group.resetTimezone;
  return d.toISOString().slice(0, 10);
}

export function minuteWindowStartMs(
  clock: Clock = systemClock,
  windowSeconds = 60,
): number {
  const now = clock.now().getTime();
  const windowMs = windowSeconds * 1000;
  return Math.floor(now / windowMs) * windowMs;
}

export function remainingDaily(
  reservedCount: number,
  dailyLimit: number | null | undefined,
): number | null {
  if (dailyLimit == null) return null;
  return Math.max(0, dailyLimit - reservedCount);
}

export function remainingMinute(
  requestCount: number,
  minuteLimit: number | null | undefined,
): number | null {
  if (minuteLimit == null) return null;
  return Math.max(0, minuteLimit - requestCount);
}

/**
 * Safety reserve: keep a fraction of daily allowance for higher-priority work.
 * Enforced by callers that pass an effective limit.
 */
export function applySafetyReserve(
  dailyLimit: number | null | undefined,
  reserveRatio = 0.1,
): number | null {
  if (dailyLimit == null) return null;
  return Math.max(0, Math.floor(dailyLimit * (1 - reserveRatio)));
}
