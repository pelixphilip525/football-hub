/**
 * Durable ApiManagementStore backed by system.* tables (postgres.js).
 * Production / isolated integration must use this — never silent memory fallback.
 */
import type postgres from "postgres";
import type {
  ApiManagementStore,
  LockRow,
  RateWindowRow,
  SyncJobRow,
  UsageDailyRow,
} from "./store";
import type { CredentialHealth, CredentialRecord, QuotaGroup } from "./types";

export type SqlClient = postgres.Sql;

const DEFAULT_MAX_ATTEMPTS = 5;

function mapCredential(r: Record<string, unknown>): CredentialRecord {
  return {
    id: String(r.id),
    provider: String(r.provider_code),
    secretEnvVar: String(r.secret_env_var),
    quotaGroupId: String(r.quota_group_id),
    label: r.label == null ? null : String(r.label),
    health: String(r.health) as CredentialHealth,
    isEnabled: Boolean(r.is_enabled),
    priorityWeight: Number(r.priority_weight ?? 100),
    cooldownUntil: r.cooldown_until == null ? null : new Date(String(r.cooldown_until)).toISOString(),
  };
}

function mapJob(row: Record<string, unknown>): SyncJobRow {
  const checkpoint = (row.checkpoint_json as Record<string, unknown> | null) ?? null;
  const maxAttempts =
    typeof checkpoint?.maxAttempts === "number"
      ? checkpoint.maxAttempts
      : DEFAULT_MAX_ATTEMPTS;
  return {
    id: String(row.id),
    jobKey: String(row.job_key),
    workload: String(row.workload),
    status: String(row.status),
    priority: Number(row.priority ?? 100),
    nextRunAtMs: row.next_run_at ? new Date(String(row.next_run_at)).getTime() : null,
    leaseOwner: row.lease_owner == null ? null : String(row.lease_owner),
    leaseExpiresAtMs: row.lease_expires_at
      ? new Date(String(row.lease_expires_at)).getTime()
      : null,
    retryCount: Number(row.retry_count ?? 0),
    idempotencyKey: row.idempotency_key == null ? null : String(row.idempotency_key),
    checkpointJson: checkpoint,
    maxAttempts,
  };
}

async function reserveMinuteLocked(
  tx: SqlClient,
  quotaGroupId: string,
  windowStartMs: number,
  windowSeconds: number,
  units: number,
  minuteLimit: number | null,
): Promise<RateWindowRow | null> {
  const windowStart = new Date(windowStartMs).toISOString();
  await tx`
    select pg_advisory_xact_lock(
      hashtext(${`rlw:${quotaGroupId}`}),
      hashtext(${`${windowStartMs}:${windowSeconds}`})
    )
  `;

  const existing = await tx`
    select * from system.rate_limit_windows
    where quota_group_id = ${quotaGroupId}
      and window_start = ${windowStart}::timestamptz
      and window_seconds = ${windowSeconds}
    order by created_at asc
    limit 1
    for update
  `;

  if (existing[0]) {
    const rows = await tx`
      update system.rate_limit_windows
      set request_count = request_count + ${units}, updated_at = now()
      where id = ${String(existing[0].id)}
        and (${minuteLimit}::int is null or request_count + ${units} <= ${minuteLimit})
      returning *
    `;
    const r = rows[0];
    if (!r) return null;
    return {
      quotaGroupId: String(r.quota_group_id),
      windowStartMs,
      windowSeconds: Number(r.window_seconds),
      requestCount: Number(r.request_count),
    };
  }

  if (minuteLimit != null && units > minuteLimit) return null;

  try {
    const rows = await tx`
      insert into system.rate_limit_windows (
        quota_group_id, window_start, window_seconds, request_count
      ) values (
        ${quotaGroupId}, ${windowStart}::timestamptz, ${windowSeconds}, ${units}
      )
      returning *
    `;
    const r = rows[0]!;
    return {
      quotaGroupId: String(r.quota_group_id),
      windowStartMs,
      windowSeconds: Number(r.window_seconds),
      requestCount: Number(r.request_count),
    };
  } catch {
    // Concurrent insert without unique index: re-select and conditional update.
    const again = await tx`
      select * from system.rate_limit_windows
      where quota_group_id = ${quotaGroupId}
        and window_start = ${windowStart}::timestamptz
        and window_seconds = ${windowSeconds}
      order by created_at asc
      limit 1
      for update
    `;
    if (!again[0]) return null;
    const rows = await tx`
      update system.rate_limit_windows
      set request_count = request_count + ${units}, updated_at = now()
      where id = ${String(again[0].id)}
        and (${minuteLimit}::int is null or request_count + ${units} <= ${minuteLimit})
      returning *
    `;
    const r = rows[0];
    if (!r) return null;
    return {
      quotaGroupId: String(r.quota_group_id),
      windowStartMs,
      windowSeconds: Number(r.window_seconds),
      requestCount: Number(r.request_count),
    };
  }
}

export function createSqlStore(sql: SqlClient): ApiManagementStore {
  const store: ApiManagementStore = {
    async ensureQuotaGroup(input) {
      const rows = await sql`
        insert into system.api_quota_groups (
          provider_code, name, shared_allowance, daily_limit, minute_limit, reset_timezone
        ) values (
          ${input.providerCode},
          ${input.name},
          ${input.sharedAllowance},
          ${input.dailyLimit},
          ${input.minuteLimit},
          ${input.resetTimezone}
        )
        on conflict (provider_code, name) do update
          set shared_allowance = excluded.shared_allowance,
              daily_limit = excluded.daily_limit,
              minute_limit = excluded.minute_limit,
              reset_timezone = excluded.reset_timezone,
              updated_at = now()
        returning *
      `;
      const r = rows[0]!;
      return {
        id: String(r.id),
        provider: String(r.provider_code),
        name: String(r.name),
        sharedAllowance: Boolean(r.shared_allowance),
        dailyLimit: r.daily_limit == null ? null : Number(r.daily_limit),
        minuteLimit: r.minute_limit == null ? null : Number(r.minute_limit),
        resetTimezone: r.reset_timezone == null ? null : String(r.reset_timezone),
      } satisfies QuotaGroup;
    },

    async listQuotaGroups(providerCode) {
      const rows = providerCode
        ? await sql`select * from system.api_quota_groups where provider_code = ${providerCode}`
        : await sql`select * from system.api_quota_groups`;
      return rows.map(
        (r) =>
          ({
            id: String(r.id),
            provider: String(r.provider_code),
            name: String(r.name),
            sharedAllowance: Boolean(r.shared_allowance),
            dailyLimit: r.daily_limit == null ? null : Number(r.daily_limit),
            minuteLimit: r.minute_limit == null ? null : Number(r.minute_limit),
            resetTimezone: r.reset_timezone == null ? null : String(r.reset_timezone),
          }) satisfies QuotaGroup,
      );
    },

    async getQuotaGroup(id) {
      const rows = await sql`select * from system.api_quota_groups where id = ${id} limit 1`;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r.id),
        provider: String(r.provider_code),
        name: String(r.name),
        sharedAllowance: Boolean(r.shared_allowance),
        dailyLimit: r.daily_limit == null ? null : Number(r.daily_limit),
        minuteLimit: r.minute_limit == null ? null : Number(r.minute_limit),
        resetTimezone: r.reset_timezone == null ? null : String(r.reset_timezone),
      };
    },

    async upsertCredentialRef(input) {
      const rows = await sql`
        insert into system.api_credential_refs (
          provider_code, secret_env_var, quota_group_id, label, health, is_enabled, priority_weight
        ) values (
          ${input.providerCode},
          ${input.secretEnvVar},
          ${input.quotaGroupId},
          ${input.label ?? null},
          ${input.health ?? "unknown"},
          ${input.isEnabled ?? true},
          ${input.priorityWeight ?? 100}
        )
        on conflict (secret_env_var) do update
          set provider_code = excluded.provider_code,
              quota_group_id = excluded.quota_group_id,
              label = coalesce(excluded.label, system.api_credential_refs.label),
              health = coalesce(excluded.health, system.api_credential_refs.health),
              is_enabled = coalesce(excluded.is_enabled, system.api_credential_refs.is_enabled),
              priority_weight = coalesce(excluded.priority_weight, system.api_credential_refs.priority_weight),
              updated_at = now()
        returning *
      `;
      const r = rows[0]!;
      return mapCredential(r);
    },

    async listCredentials(providerCode) {
      const rows = await sql`
        select * from system.api_credential_refs where provider_code = ${providerCode}
      `;
      return rows.map((r) => mapCredential(r));
    },

    async getCredential(id) {
      const rows = await sql`select * from system.api_credential_refs where id = ${id} limit 1`;
      const r = rows[0];
      if (!r) return null;
      return mapCredential(r);
    },

    async setCredentialEnabled(id, enabled) {
      await sql`
        update system.api_credential_refs
        set is_enabled = ${enabled}, updated_at = now()
        where id = ${id}
      `;
    },

    async setCredentialHealth(id, health) {
      if (health === "healthy") {
        await sql`
          update system.api_credential_refs
          set health = ${health}, last_success_at = now(), updated_at = now()
          where id = ${id}
        `;
        return;
      }
      await sql`
        update system.api_credential_refs
        set health = ${health}, updated_at = now()
        where id = ${id}
      `;
    },

    async setCredentialCooldown(id, untilIso) {
      await sql`
        update system.api_credential_refs
        set cooldown_until = ${untilIso}::timestamptz, updated_at = now()
        where id = ${id}
      `;
    },

    async getOrCreateUsageDaily(quotaGroupId, usageDate) {
      const rows = await sql`
        insert into system.api_usage_daily (quota_group_id, usage_date, reserved_count, confirmed_count)
        values (${quotaGroupId}, ${usageDate}, 0, 0)
        on conflict (quota_group_id, usage_date) do update
          set updated_at = system.api_usage_daily.updated_at
        returning *
      `;
      const r = rows[0]!;
      return {
        quotaGroupId: String(r.quota_group_id),
        usageDate: String(r.usage_date),
        reservedCount: Number(r.reserved_count),
        confirmedCount: Number(r.confirmed_count),
      } satisfies UsageDailyRow;
    },

    async tryReserveDaily(quotaGroupId, usageDate, units, dailyLimit) {
      await this.getOrCreateUsageDaily(quotaGroupId, usageDate);
      if (dailyLimit == null) {
        const rows = await sql`
          update system.api_usage_daily
          set reserved_count = reserved_count + ${units}, updated_at = now()
          where quota_group_id = ${quotaGroupId} and usage_date = ${usageDate}
          returning *
        `;
        const r = rows[0]!;
        return {
          quotaGroupId: String(r.quota_group_id),
          usageDate: String(r.usage_date),
          reservedCount: Number(r.reserved_count),
          confirmedCount: Number(r.confirmed_count),
        };
      }
      const rows = await sql`
        update system.api_usage_daily
        set reserved_count = reserved_count + ${units}, updated_at = now()
        where quota_group_id = ${quotaGroupId}
          and usage_date = ${usageDate}
          and reserved_count + ${units} <= ${dailyLimit}
        returning *
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        quotaGroupId: String(r.quota_group_id),
        usageDate: String(r.usage_date),
        reservedCount: Number(r.reserved_count),
        confirmedCount: Number(r.confirmed_count),
      };
    },

    async confirmDaily(quotaGroupId, usageDate, units) {
      await sql`
        update system.api_usage_daily
        set confirmed_count = confirmed_count + ${units}, updated_at = now()
        where quota_group_id = ${quotaGroupId} and usage_date = ${usageDate}
      `;
    },

    async tryReserveMinute(
      quotaGroupId,
      windowStartMs,
      windowSeconds,
      units,
      minuteLimit,
    ) {
      return sql.begin(async (tx) =>
        reserveMinuteLocked(
          tx as unknown as SqlClient,
          quotaGroupId,
          windowStartMs,
          windowSeconds,
          units,
          minuteLimit,
        ),
      );
    },

    async tryReserveDailyAndMinute(input) {
      return sql.begin(async (tx) => {
        const client = tx as unknown as SqlClient;
        await client`
          select pg_advisory_xact_lock(hashtext(${`quota:${input.quotaGroupId}`}))
        `;

        await client`
          insert into system.api_usage_daily (quota_group_id, usage_date, reserved_count, confirmed_count)
          values (${input.quotaGroupId}, ${input.usageDate}, 0, 0)
          on conflict (quota_group_id, usage_date) do nothing
        `;

        let dailyRows;
        if (input.dailyLimit == null) {
          dailyRows = await client`
            update system.api_usage_daily
            set reserved_count = reserved_count + ${input.units}, updated_at = now()
            where quota_group_id = ${input.quotaGroupId} and usage_date = ${input.usageDate}
            returning *
          `;
        } else {
          dailyRows = await client`
            update system.api_usage_daily
            set reserved_count = reserved_count + ${input.units}, updated_at = now()
            where quota_group_id = ${input.quotaGroupId}
              and usage_date = ${input.usageDate}
              and reserved_count + ${input.units} <= ${input.dailyLimit}
            returning *
          `;
        }
        const dailyRow = dailyRows[0];
        if (!dailyRow) return null;

        const minute = await reserveMinuteLocked(
          client,
          input.quotaGroupId,
          input.windowStartMs,
          input.windowSeconds,
          input.units,
          input.minuteLimit,
        );
        if (!minute) {
          // Roll back the whole transaction so daily is not left incremented.
          throw new Error("MINUTE_EXHAUSTED_ROLLBACK");
        }

        return {
          daily: {
            quotaGroupId: String(dailyRow.quota_group_id),
            usageDate: String(dailyRow.usage_date),
            reservedCount: Number(dailyRow.reserved_count),
            confirmedCount: Number(dailyRow.confirmed_count),
          },
          minute,
        };
      }).catch((err: unknown) => {
        if (err instanceof Error && err.message === "MINUTE_EXHAUSTED_ROLLBACK") {
          return null;
        }
        throw err;
      });
    },

    async tryAcquireLock(lockKey, owner, expiresAtMs, nowMs) {
      const expiresAt = new Date(expiresAtMs).toISOString();
      const now = new Date(nowMs).toISOString();
      const existing = await sql`
        select * from system.distributed_locks where lock_key = ${lockKey} limit 1
      `;
      if (existing[0]) {
        const exp = new Date(String(existing[0].expires_at)).getTime();
        const curOwner = String(existing[0].owner);
        if (exp > nowMs && curOwner !== owner) return false;
        await sql`
          update system.distributed_locks
          set owner = ${owner}, expires_at = ${expiresAt}::timestamptz, updated_at = now()
          where lock_key = ${lockKey}
            and (expires_at <= ${now}::timestamptz or owner = ${owner})
        `;
        const check = await sql`
          select owner from system.distributed_locks where lock_key = ${lockKey} limit 1
        `;
        return check[0] != null && String(check[0].owner) === owner;
      }
      try {
        await sql`
          insert into system.distributed_locks (lock_key, owner, expires_at)
          values (${lockKey}, ${owner}, ${expiresAt}::timestamptz)
        `;
        return true;
      } catch {
        return false;
      }
    },

    async releaseLock(lockKey, owner) {
      await sql`
        delete from system.distributed_locks
        where lock_key = ${lockKey} and owner = ${owner}
      `;
    },

    async transferLock(lockKey, fromOwner, toOwner, expiresAtMs) {
      const rows = await sql`
        update system.distributed_locks
        set owner = ${toOwner}, expires_at = ${new Date(expiresAtMs).toISOString()}::timestamptz, updated_at = now()
        where lock_key = ${lockKey} and owner = ${fromOwner}
        returning lock_key
      `;
      return rows.length > 0;
    },

    async getLock(lockKey) {
      const rows = await sql`
        select * from system.distributed_locks where lock_key = ${lockKey} limit 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        lockKey: String(r.lock_key),
        owner: String(r.owner),
        expiresAtMs: new Date(String(r.expires_at)).getTime(),
      } satisfies LockRow;
    },

    async upsertJob(input) {
      const checkpoint = {
        ...(input.checkpointJson ?? {}),
        ...(input.maxAttempts != null ? { maxAttempts: input.maxAttempts } : {}),
      };
      const checkpointJson =
        Object.keys(checkpoint).length > 0 ? JSON.stringify(checkpoint) : null;
      const rows = await sql`
        insert into system.sync_jobs (
          job_key, workload, status, priority, next_run_at, idempotency_key, checkpoint_json
        ) values (
          ${input.jobKey},
          ${input.workload},
          ${input.status ?? "idle"},
          ${input.priority ?? 100},
          ${input.nextRunAtMs == null ? null : new Date(input.nextRunAtMs).toISOString()}::timestamptz,
          ${input.idempotencyKey ?? null},
          ${checkpointJson}::jsonb
        )
        on conflict (job_key) do update
          set workload = excluded.workload,
              status = coalesce(excluded.status, system.sync_jobs.status),
              priority = coalesce(excluded.priority, system.sync_jobs.priority),
              next_run_at = coalesce(excluded.next_run_at, system.sync_jobs.next_run_at),
              idempotency_key = coalesce(excluded.idempotency_key, system.sync_jobs.idempotency_key),
              checkpoint_json = coalesce(excluded.checkpoint_json, system.sync_jobs.checkpoint_json),
              updated_at = now()
        returning *
      `;
      return mapJob(rows[0] as Record<string, unknown>);
    },

    async claimJob({ owner, nowMs, leaseMs, workloads }) {
      const nowIso = new Date(nowMs).toISOString();
      const leaseIso = new Date(nowMs + leaseMs).toISOString();
      const rows =
        workloads && workloads.length > 0
          ? await sql`
              update system.sync_jobs
              set status = 'running',
                  lease_owner = ${owner},
                  lease_expires_at = ${leaseIso}::timestamptz,
                  updated_at = now()
              where id = (
                select id from system.sync_jobs
                where status in ('idle','queued','retry')
                  and workload = any(${workloads})
                  and (next_run_at is null or next_run_at <= ${nowIso}::timestamptz)
                  and (lease_expires_at is null or lease_expires_at <= ${nowIso}::timestamptz or lease_owner = ${owner})
                order by priority asc, job_key asc
                for update skip locked
                limit 1
              )
              returning *
            `
          : await sql`
              update system.sync_jobs
              set status = 'running',
                  lease_owner = ${owner},
                  lease_expires_at = ${leaseIso}::timestamptz,
                  updated_at = now()
              where id = (
                select id from system.sync_jobs
                where status in ('idle','queued','retry')
                  and (next_run_at is null or next_run_at <= ${nowIso}::timestamptz)
                  and (lease_expires_at is null or lease_expires_at <= ${nowIso}::timestamptz or lease_owner = ${owner})
                order by priority asc, job_key asc
                for update skip locked
                limit 1
              )
              returning *
            `;
      const r = rows[0];
      return r ? mapJob(r as Record<string, unknown>) : null;
    },

    async recoverExpiredLeases(nowMs) {
      const rows = await sql`
        update system.sync_jobs
        set status = 'retry', lease_owner = null, lease_expires_at = null, updated_at = now()
        where status = 'running'
          and lease_expires_at is not null
          and lease_expires_at <= ${new Date(nowMs).toISOString()}::timestamptz
        returning id`;
      return rows.length;
    },

    async completeJob(id, status) {
      if (status === "completed") {
        await sql`
          update system.sync_jobs
          set status = 'completed', lease_owner = null, lease_expires_at = null, updated_at = now()
          where id = ${id}
        `;
        return;
      }
      await sql`
        update system.sync_jobs
        set status = 'failed',
            lease_owner = null,
            lease_expires_at = null,
            retry_count = retry_count + 1,
            updated_at = now()
        where id = ${id}
      `;
    },
  };

  return store;
}
