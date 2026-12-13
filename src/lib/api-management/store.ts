/**
 * Persistence abstraction for quota/credentials/jobs.
 * Memory store powers unit tests; SqlStore uses neon/postgres for integration.
 */

import type { CredentialHealth, CredentialRecord, QuotaGroup } from "./types";

export type UsageDailyRow = {
  quotaGroupId: string;
  usageDate: string;
  reservedCount: number;
  confirmedCount: number;
};

export type RateWindowRow = {
  quotaGroupId: string;
  windowStartMs: number;
  windowSeconds: number;
  requestCount: number;
};

export type LockRow = {
  lockKey: string;
  owner: string;
  expiresAtMs: number;
};

export type SyncJobRow = {
  id: string;
  jobKey: string;
  workload: string;
  status: string;
  priority: number;
  nextRunAtMs: number | null;
  leaseOwner: string | null;
  leaseExpiresAtMs: number | null;
  retryCount: number;
  idempotencyKey: string | null;
  checkpointJson: Record<string, unknown> | null;
  maxAttempts: number;
};

export interface ApiManagementStore {
  ensureQuotaGroup(input: {
    providerCode: string;
    name: string;
    sharedAllowance: boolean;
    dailyLimit: number | null;
    minuteLimit: number | null;
    resetTimezone: string | null;
  }): Promise<QuotaGroup>;

  listQuotaGroups(providerCode?: string): Promise<QuotaGroup[]>;
  getQuotaGroup(id: string): Promise<QuotaGroup | null>;

  upsertCredentialRef(input: {
    providerCode: string;
    secretEnvVar: string;
    quotaGroupId: string;
    label?: string | null;
    health?: CredentialHealth;
    isEnabled?: boolean;
    priorityWeight?: number;
  }): Promise<CredentialRecord>;

  listCredentials(providerCode: string): Promise<CredentialRecord[]>;
  getCredential(id: string): Promise<CredentialRecord | null>;
  setCredentialEnabled(id: string, enabled: boolean): Promise<void>;
  setCredentialHealth(id: string, health: CredentialHealth): Promise<void>;
  /** Writes system.api_credential_refs.cooldown_until when the store is durable. */
  setCredentialCooldown?(id: string, untilIso: string): Promise<void>;
  /** Moves a held lock to a new owner. Used so a quota confirmation is recorded once. */
  transferLock?(lockKey: string, fromOwner: string, toOwner: string, expiresAtMs: number): Promise<boolean>;

  getOrCreateUsageDaily(
    quotaGroupId: string,
    usageDate: string,
  ): Promise<UsageDailyRow>;

  /**
   * Atomic daily reservation. Returns updated row or null if limit would exceed.
   */
  tryReserveDaily(
    quotaGroupId: string,
    usageDate: string,
    units: number,
    dailyLimit: number | null,
  ): Promise<UsageDailyRow | null>;

  confirmDaily(
    quotaGroupId: string,
    usageDate: string,
    units: number,
  ): Promise<void>;

  tryReserveMinute(
    quotaGroupId: string,
    windowStartMs: number,
    windowSeconds: number,
    units: number,
    minuteLimit: number | null,
  ): Promise<RateWindowRow | null>;

  /**
   * Optional atomic daily+minute reservation (SqlStore).
   * When present, reserveQuota prefers this so minute failure does not leave a dangling daily increment.
   */
  tryReserveDailyAndMinute?(input: {
    quotaGroupId: string;
    usageDate: string;
    windowStartMs: number;
    windowSeconds: number;
    units: number;
    dailyLimit: number | null;
    minuteLimit: number | null;
  }): Promise<{ daily: UsageDailyRow; minute: RateWindowRow } | null>;

  tryAcquireLock(
    lockKey: string,
    owner: string,
    expiresAtMs: number,
    nowMs: number,
  ): Promise<boolean>;

  releaseLock(lockKey: string, owner: string): Promise<void>;
  getLock(lockKey: string): Promise<LockRow | null>;

  upsertJob(input: {
    jobKey: string;
    workload: string;
    priority?: number;
    status?: string;
    nextRunAtMs?: number | null;
    idempotencyKey?: string | null;
    checkpointJson?: Record<string, unknown> | null;
    maxAttempts?: number;
  }): Promise<SyncJobRow>;

  claimJob(input: {
    owner: string;
    nowMs: number;
    leaseMs: number;
    workloads?: string[];
  }): Promise<SyncJobRow | null>;

  recoverExpiredLeases(nowMs: number): Promise<number>;

  completeJob(id: string, status: "completed" | "failed", error?: string): Promise<void>;
}

function newId(): string {
  return crypto.randomUUID();
}

export function createMemoryStore(): ApiManagementStore {
  const groups = new Map<string, QuotaGroup>();
  const groupByProviderName = new Map<string, string>();
  const credentials = new Map<string, CredentialRecord>();
  const credByEnv = new Map<string, string>();
  const usage = new Map<string, UsageDailyRow>();
  const windows = new Map<string, RateWindowRow>();
  const locks = new Map<string, LockRow>();
  const jobs = new Map<string, SyncJobRow>();
  const jobsByKey = new Map<string, string>();

  const store: ApiManagementStore & { __memory: true } = {
    __memory: true,
    async ensureQuotaGroup(input) {
      const key = `${input.providerCode}::${input.name}`;
      const existingId = groupByProviderName.get(key);
      if (existingId) {
        return groups.get(existingId)!;
      }
      const id = newId();
      const g: QuotaGroup = {
        id,
        provider: input.providerCode,
        name: input.name,
        sharedAllowance: input.sharedAllowance,
        dailyLimit: input.dailyLimit,
        minuteLimit: input.minuteLimit,
        resetTimezone: input.resetTimezone,
      };
      groups.set(id, g);
      groupByProviderName.set(key, id);
      return g;
    },

    async listQuotaGroups(providerCode) {
      return [...groups.values()].filter(
        (g) => !providerCode || g.provider === providerCode,
      );
    },

    async getQuotaGroup(id) {
      return groups.get(id) ?? null;
    },

    async upsertCredentialRef(input) {
      const existingId = credByEnv.get(input.secretEnvVar);
      if (existingId) {
        const cur = credentials.get(existingId)!;
        const next: CredentialRecord = {
          ...cur,
          provider: input.providerCode,
          quotaGroupId: input.quotaGroupId,
          label: input.label ?? cur.label,
          health: input.health ?? cur.health,
          isEnabled: input.isEnabled ?? cur.isEnabled,
          priorityWeight: input.priorityWeight ?? cur.priorityWeight,
        };
        credentials.set(existingId, next);
        return next;
      }
      const id = newId();
      const row: CredentialRecord = {
        id,
        provider: input.providerCode,
        secretEnvVar: input.secretEnvVar,
        quotaGroupId: input.quotaGroupId,
        label: input.label ?? null,
        health: input.health ?? "unknown",
        isEnabled: input.isEnabled ?? true,
        priorityWeight: input.priorityWeight ?? 100,
      };
      credentials.set(id, row);
      credByEnv.set(input.secretEnvVar, id);
      return row;
    },

    async listCredentials(providerCode) {
      return [...credentials.values()].filter((c) => c.provider === providerCode);
    },

    async getCredential(id) {
      return credentials.get(id) ?? null;
    },

    async setCredentialEnabled(id, enabled) {
      const c = credentials.get(id);
      if (!c) return;
      credentials.set(id, { ...c, isEnabled: enabled });
    },

    async setCredentialHealth(id, health) {
      const c = credentials.get(id);
      if (!c) return;
      credentials.set(id, { ...c, health });
    },

    async getOrCreateUsageDaily(quotaGroupId, usageDate) {
      const key = `${quotaGroupId}::${usageDate}`;
      let row = usage.get(key);
      if (!row) {
        row = {
          quotaGroupId,
          usageDate,
          reservedCount: 0,
          confirmedCount: 0,
        };
        usage.set(key, row);
      }
      return { ...row };
    },

    async tryReserveDaily(quotaGroupId, usageDate, units, dailyLimit) {
      const key = `${quotaGroupId}::${usageDate}`;
      const row = await this.getOrCreateUsageDaily(quotaGroupId, usageDate);
      if (dailyLimit != null && row.reservedCount + units > dailyLimit) {
        return null;
      }
      const next = {
        ...row,
        reservedCount: row.reservedCount + units,
      };
      usage.set(key, next);
      return { ...next };
    },

    async confirmDaily(quotaGroupId, usageDate, units) {
      const key = `${quotaGroupId}::${usageDate}`;
      const row = await this.getOrCreateUsageDaily(quotaGroupId, usageDate);
      usage.set(key, {
        ...row,
        confirmedCount: row.confirmedCount + units,
      });
    },

    async tryReserveMinute(
      quotaGroupId,
      windowStartMs,
      windowSeconds,
      units,
      minuteLimit,
    ) {
      const key = `${quotaGroupId}::${windowStartMs}::${windowSeconds}`;
      let row = windows.get(key);
      if (!row) {
        row = {
          quotaGroupId,
          windowStartMs,
          windowSeconds,
          requestCount: 0,
        };
      }
      if (minuteLimit != null && row.requestCount + units > minuteLimit) {
        return null;
      }
      const next = { ...row, requestCount: row.requestCount + units };
      windows.set(key, next);
      return { ...next };
    },

    async tryReserveDailyAndMinute(input) {
      const dailyKey = `${input.quotaGroupId}::${input.usageDate}`;
      let dailyRow = usage.get(dailyKey);
      if (!dailyRow) {
        dailyRow = {
          quotaGroupId: input.quotaGroupId,
          usageDate: input.usageDate,
          reservedCount: 0,
          confirmedCount: 0,
        };
      }
      if (
        input.dailyLimit != null &&
        dailyRow.reservedCount + input.units > input.dailyLimit
      ) {
        return null;
      }
      const dailyNext = {
        ...dailyRow,
        reservedCount: dailyRow.reservedCount + input.units,
      };
      usage.set(dailyKey, dailyNext);

      const minuteKey = `${input.quotaGroupId}::${input.windowStartMs}::${input.windowSeconds}`;
      let minuteRow = windows.get(minuteKey);
      if (!minuteRow) {
        minuteRow = {
          quotaGroupId: input.quotaGroupId,
          windowStartMs: input.windowStartMs,
          windowSeconds: input.windowSeconds,
          requestCount: 0,
        };
      }
      if (
        input.minuteLimit != null &&
        minuteRow.requestCount + input.units > input.minuteLimit
      ) {
        usage.set(dailyKey, dailyRow);
        return null;
      }
      const minuteNext = {
        ...minuteRow,
        requestCount: minuteRow.requestCount + input.units,
      };
      windows.set(minuteKey, minuteNext);
      return { daily: { ...dailyNext }, minute: { ...minuteNext } };
    },

    async tryAcquireLock(lockKey, owner, expiresAtMs, nowMs) {
      const existing = locks.get(lockKey);
      if (existing && existing.expiresAtMs > nowMs && existing.owner !== owner) {
        return false;
      }
      locks.set(lockKey, { lockKey, owner, expiresAtMs });
      return true;
    },

    async releaseLock(lockKey, owner) {
      const existing = locks.get(lockKey);
      if (existing && existing.owner === owner) {
        locks.delete(lockKey);
      }
    },

    async transferLock(lockKey, fromOwner, toOwner, expiresAtMs) {
      const existing = locks.get(lockKey);
      if (!existing || existing.owner !== fromOwner) return false;
      locks.set(lockKey, { lockKey, owner: toOwner, expiresAtMs });
      return true;
    },

    async getLock(lockKey) {
      return locks.get(lockKey) ?? null;
    },

    async upsertJob(input) {
      const existingId = jobsByKey.get(input.jobKey);
      if (existingId) {
        const cur = jobs.get(existingId)!;
        const next: SyncJobRow = {
          ...cur,
          workload: input.workload,
          priority: input.priority ?? cur.priority,
          status: input.status ?? cur.status,
          nextRunAtMs:
            input.nextRunAtMs === undefined ? cur.nextRunAtMs : input.nextRunAtMs,
          idempotencyKey:
            input.idempotencyKey === undefined
              ? cur.idempotencyKey
              : input.idempotencyKey,
          checkpointJson:
            input.checkpointJson === undefined
              ? cur.checkpointJson
              : input.checkpointJson,
          maxAttempts: input.maxAttempts ?? cur.maxAttempts,
        };
        jobs.set(existingId, next);
        return { ...next };
      }
      const id = newId();
      const row: SyncJobRow = {
        id,
        jobKey: input.jobKey,
        workload: input.workload,
        status: input.status ?? "idle",
        priority: input.priority ?? 100,
        nextRunAtMs: input.nextRunAtMs ?? null,
        leaseOwner: null,
        leaseExpiresAtMs: null,
        retryCount: 0,
        idempotencyKey: input.idempotencyKey ?? null,
        checkpointJson: input.checkpointJson ?? null,
        maxAttempts: input.maxAttempts ?? 5,
      };
      jobs.set(id, row);
      jobsByKey.set(input.jobKey, id);
      return { ...row };
    },

    async claimJob({ owner, nowMs, leaseMs, workloads }) {
      const candidates = [...jobs.values()]
        .filter((j) => ["idle", "queued", "retry"].includes(j.status))
        .filter((j) => !workloads || workloads.includes(j.workload))
        .filter((j) => j.nextRunAtMs == null || j.nextRunAtMs <= nowMs)
        .filter(
          (j) =>
            !j.leaseExpiresAtMs ||
            j.leaseExpiresAtMs <= nowMs ||
            j.leaseOwner === owner,
        )
        .sort((a, b) => a.priority - b.priority || a.jobKey.localeCompare(b.jobKey));

      const job = candidates[0];
      if (!job) return null;
      const next: SyncJobRow = {
        ...job,
        status: "running",
        leaseOwner: owner,
        leaseExpiresAtMs: nowMs + leaseMs,
      };
      jobs.set(job.id, next);
      return { ...next };
    },

    async recoverExpiredLeases(nowMs) {
      let recovered = 0;
      for (const [id, job] of jobs) {
        if (job.status === "running" && job.leaseExpiresAtMs != null && job.leaseExpiresAtMs <= nowMs) {
          jobs.set(id, { ...job, status: "retry", leaseOwner: null, leaseExpiresAtMs: null });
          recovered += 1;
        }
      }
      return recovered;
    },

    async completeJob(id, status) {
      const job = jobs.get(id);
      if (!job) return;
      jobs.set(id, {
        ...job,
        status: status === "completed" ? "completed" : "failed",
        leaseOwner: null,
        leaseExpiresAtMs: null,
        retryCount:
          status === "failed" ? job.retryCount + 1 : job.retryCount,
      });
    },
  };
  return store;
}
