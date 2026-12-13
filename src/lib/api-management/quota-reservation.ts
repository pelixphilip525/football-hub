/**
 * Atomic quota reservation lifecycle:
 * 1. Acquire idempotent lock for requestKey (prevents duplicate reserve).
 * 2. Reserve daily + minute windows conditionally.
 * 3. On success: return reservation; caller executes request.
 * 4. On HTTP success: confirmDaily (confirmed_count++).
 * 5. On permanent failure before send: release is not a "refund" of uncertain
 *    network — only release lock; reserved_count stays (conservative).
 * 6. Timeouts / uncertain failures: do NOT refund reserved_count.
 */

import { systemClock } from "./clock";
import { minuteWindowStartMs, usageDateKey } from "./quota-manager";
import type { ApiManagementStore } from "./store";
import type { Clock, QuotaGroup, QuotaReservation } from "./types";

export type ReserveInput = {
  store: ApiManagementStore;
  quotaGroup: QuotaGroup;
  requestKey: string;
  units?: number;
  credentialId?: string | null;
  clock?: Clock;
  owner?: string;
  /** Effective daily cap after safety reserve (optional). */
  effectiveDailyLimit?: number | null;
  lockTtlMs?: number;
};

export type ReserveResult =
  | { ok: true; reservation: QuotaReservation; alreadyReserved: boolean }
  | { ok: false; reason: "duplicate_in_flight" | "daily_exhausted" | "minute_exhausted"; message: string };

function reservationLockKey(requestKey: string): string {
  return `quota:reserve:${requestKey}`;
}

export async function reserveQuota(input: ReserveInput): Promise<ReserveResult> {
  const clock = input.clock ?? systemClock;
  const units = input.units ?? 1;
  const owner = input.owner ?? `reserve:${input.requestKey}`;
  const nowMs = clock.now().getTime();
  const lockTtlMs = input.lockTtlMs ?? 120_000;
  const lockKey = reservationLockKey(input.requestKey);

  const existing = await input.store.getLock(lockKey);
  if (existing && existing.expiresAtMs > nowMs) {
    if (existing.owner === owner) {
      return {
        ok: true,
        alreadyReserved: true,
        reservation: {
          credentialId: input.credentialId ?? null,
          quotaGroupId: input.quotaGroup.id,
          units,
          reservedAt: clock.now().toISOString(),
          requestKey: input.requestKey,
          status: "reserved",
        },
      };
    }
    return {
      ok: false,
      reason: "duplicate_in_flight",
      message: "Reservation already held by another execution attempt",
    };
  }

  const acquired = await input.store.tryAcquireLock(
    lockKey,
    owner,
    nowMs + lockTtlMs,
    nowMs,
  );

  if (!acquired) {
    return {
      ok: false,
      reason: "duplicate_in_flight",
      message: "Reservation already held by another execution attempt",
    };
  }

  const date = usageDateKey(input.quotaGroup, clock);
  const dailyLimit =
    input.effectiveDailyLimit !== undefined
      ? input.effectiveDailyLimit
      : (input.quotaGroup.dailyLimit ?? null);
  const windowStart = minuteWindowStartMs(clock, 60);
  const minuteLimit = input.quotaGroup.minuteLimit ?? null;

  if (typeof input.store.tryReserveDailyAndMinute === "function") {
    const both = await input.store.tryReserveDailyAndMinute({
      quotaGroupId: input.quotaGroup.id,
      usageDate: date,
      windowStartMs: windowStart,
      windowSeconds: 60,
      units,
      dailyLimit,
      minuteLimit,
    });
    if (!both) {
      await input.store.releaseLock(lockKey, owner);
      // Ambiguous which window failed; probe daily remaining for clearer reason.
      const usage = await input.store.getOrCreateUsageDaily(input.quotaGroup.id, date);
      const dailyBlocked =
        dailyLimit != null && usage.reservedCount + units > dailyLimit;
      return {
        ok: false,
        reason: dailyBlocked ? "daily_exhausted" : "minute_exhausted",
        message: dailyBlocked
          ? "Daily quota exhausted for group"
          : "Per-minute rate window exhausted for group",
      };
    }
  } else {
    const daily = await input.store.tryReserveDaily(
      input.quotaGroup.id,
      date,
      units,
      dailyLimit,
    );
    if (!daily) {
      await input.store.releaseLock(lockKey, owner);
      return {
        ok: false,
        reason: "daily_exhausted",
        message: "Daily quota exhausted for group",
      };
    }

    const minute = await input.store.tryReserveMinute(
      input.quotaGroup.id,
      windowStart,
      60,
      units,
      minuteLimit,
    );
    if (!minute) {
      // Memory/fallback path: do not refund uncertain daily — release lock only.
      await input.store.releaseLock(lockKey, owner);
      return {
        ok: false,
        reason: "minute_exhausted",
        message: "Per-minute rate window exhausted for group",
      };
    }
  }

  return {
    ok: true,
    alreadyReserved: false,
    reservation: {
      credentialId: input.credentialId ?? null,
      quotaGroupId: input.quotaGroup.id,
      units,
      reservedAt: clock.now().toISOString(),
      requestKey: input.requestKey,
      status: "reserved",
    },
  };
}

export async function confirmReservation(
  store: ApiManagementStore,
  reservation: QuotaReservation,
  quotaGroup: QuotaGroup,
  clock: Clock = systemClock,
): Promise<void> {
  const lockKey = reservationLockKey(reservation.requestKey);
  const confirmedOwner = `confirmed:${reservation.requestKey}`;
  const existing = await store.getLock(lockKey);
  if (existing?.owner === confirmedOwner) return;
  const date = usageDateKey(quotaGroup, clock);
  await store.confirmDaily(reservation.quotaGroupId, date, reservation.units);
  if (existing && store.transferLock) {
    await store.transferLock(lockKey, existing.owner, confirmedOwner, existing.expiresAtMs);
  }
}

/**
 * Reconcile reserved vs provider-reported remaining when headers exist.
 * Does not invent refunds — only records confirmed usage.
 */
export function reconcileFromHeaders(headers: {
  remaining?: string | null;
  limit?: string | null;
  reset?: string | null;
}): {
  remaining: number | null;
  limit: number | null;
  resetEpoch: number | null;
} {
  const remaining = headers.remaining != null ? Number(headers.remaining) : NaN;
  const limit = headers.limit != null ? Number(headers.limit) : NaN;
  const reset = headers.reset != null ? Number(headers.reset) : NaN;
  return {
    remaining: Number.isFinite(remaining) ? remaining : null,
    limit: Number.isFinite(limit) ? limit : null,
    resetEpoch: Number.isFinite(reset) ? reset : null,
  };
}
