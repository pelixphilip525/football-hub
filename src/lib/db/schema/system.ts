import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { competitions } from "./core";
import { timestamps } from "./_shared";

export const systemSchema = pgSchema("system");

export const infrastructureMeta = systemSchema.table(
  "infrastructure_meta",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: text("key").notNull(),
    value: text("value"),
    valueJson: jsonb("value_json").$type<Record<string, unknown>>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("infrastructure_meta_key_unique").on(t.key)],
);

export const apiQuotaGroups = systemSchema.table(
  "api_quota_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerCode: text("provider_code").notNull(),
    name: text("name").notNull(),
    sharedAllowance: boolean("shared_allowance").default(true).notNull(),
    dailyLimit: integer("daily_limit"),
    minuteLimit: integer("minute_limit"),
    resetTimezone: text("reset_timezone"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("api_quota_groups_provider_name_unique").on(t.providerCode, t.name),
  ],
);

/** References env var names only — never plaintext secrets. */
export const apiCredentialRefs = systemSchema.table(
  "api_credential_refs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerCode: text("provider_code").notNull(),
    secretEnvVar: text("secret_env_var").notNull(),
    quotaGroupId: uuid("quota_group_id")
      .notNull()
      .references(() => apiQuotaGroups.id, { onDelete: "restrict" }),
    label: text("label"),
    health: text("health").notNull().default("unknown"),
    priorityWeight: integer("priority_weight").default(100).notNull(),
    isEnabled: boolean("is_enabled").default(true).notNull(),
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("api_credential_refs_env_unique").on(t.secretEnvVar),
    index("api_credential_refs_provider_idx").on(t.providerCode, t.isEnabled),
    index("api_credential_refs_cooldown_idx").on(t.cooldownUntil),
  ],
);

export const apiUsageDaily = systemSchema.table(
  "api_usage_daily",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quotaGroupId: uuid("quota_group_id")
      .notNull()
      .references(() => apiQuotaGroups.id, { onDelete: "cascade" }),
    usageDate: text("usage_date").notNull(),
    reservedCount: integer("reserved_count").default(0).notNull(),
    confirmedCount: integer("confirmed_count").default(0).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("api_usage_daily_unique").on(t.quotaGroupId, t.usageDate),
  ],
);

export const rateLimitWindows = systemSchema.table(
  "rate_limit_windows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quotaGroupId: uuid("quota_group_id")
      .notNull()
      .references(() => apiQuotaGroups.id, { onDelete: "cascade" }),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowSeconds: integer("window_seconds").notNull().default(60),
    requestCount: integer("request_count").default(0).notNull(),
    ...timestamps,
  },
  (t) => [
    index("rate_limit_windows_group_start_idx").on(t.quotaGroupId, t.windowStart),
  ],
);

export const syncJobs = systemSchema.table(
  "sync_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobKey: text("job_key").notNull(),
    workload: text("workload").notNull(),
    status: text("status").notNull().default("idle"),
    priority: integer("priority").default(100).notNull(),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    retryCount: integer("retry_count").default(0).notNull(),
    idempotencyKey: text("idempotency_key"),
    checkpointJson: jsonb("checkpoint_json").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("sync_jobs_job_key_unique").on(t.jobKey),
    index("sync_jobs_status_next_idx").on(t.status, t.nextRunAt),
    index("sync_jobs_open_idx")
      .on(t.status, t.nextRunAt)
      .where(sql`${t.status} IN ('idle','queued','retry')`),
  ],
);

export const jobRuns = systemSchema.table(
  "job_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => syncJobs.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    errorMessage: text("error_message"),
    metricsJson: jsonb("metrics_json").$type<Record<string, unknown>>(),
  },
  (t) => [index("job_runs_job_idx").on(t.jobId, t.startedAt)],
);

export const distributedLocks = systemSchema.table(
  "distributed_locks",
  {
    lockKey: text("lock_key").primaryKey(),
    owner: text("owner").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("distributed_locks_expires_idx").on(t.expiresAt)],
);

export const storageMetrics = systemSchema.table(
  "storage_metrics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).defaultNow().notNull(),
    databaseBytes: integer("database_bytes"),
    r2MediaBytes: integer("r2_media_bytes"),
    r2HistoryBytes: integer("r2_history_bytes"),
    notes: text("notes"),
  },
  (t) => [index("storage_metrics_measured_idx").on(t.measuredAt)],
);

export const collectionSchedules = systemSchema.table(
  "collection_schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    frequencyMinutes: integer("frequency_minutes").notNull(),
    timeZone: text("time_zone").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    competitionId: uuid("competition_id").references(() => competitions.id, { onDelete: "set null" }),
    requestBudget: integer("request_budget").notNull(),
    concurrency: smallint("concurrency").notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("collection_schedules_name_unique").on(t.name),
    index("collection_schedules_enabled_idx").on(t.enabled, t.frequencyMinutes),
    check("collection_schedules_frequency_check", sql`${t.frequencyMinutes} >= 5`),
    check("collection_schedules_budget_check", sql`${t.requestBudget} >= 0`),
    check("collection_schedules_concurrency_check", sql`${t.concurrency} >= 1 and ${t.concurrency} <= 4`),
  ],
);

export const adminAudit = systemSchema.table(
  "admin_audit",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    target: text("target"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("admin_audit_created_idx").on(t.createdAt),
    check("admin_audit_actor_check", sql`${t.actorId} ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`),
    check("admin_audit_secret_check", sql`${t.action} !~* '(secret|password|token|api[_-]?key|postgres://)' and (${t.target} is null or ${t.target} !~* '(secret|password|token|api[_-]?key|postgres://)')`),
  ],
);

export const systemLogs = systemSchema.table(
  "system_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    level: text("level").notNull(),
    category: text("category").notNull(),
    message: text("message").notNull(),
    contextJson: jsonb("context_json").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("system_logs_created_idx").on(t.createdAt, t.level)],
);
