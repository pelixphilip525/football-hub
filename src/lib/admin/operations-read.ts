import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { adminIdsFromJson, ADMIN_META_KEY } from "@/lib/admin/access";
import { infrastructureSummary, loadAdminSnapshot, operationalLines } from "@/lib/admin/overview";
import { evidenceFreshness, pageWindow, recoveryPlan, redactOperationalText } from "@/lib/admin/operations";
import { getPooledDatabaseUrl } from "@/lib/db/urls";

export type BackupRecord = {
  id: string;
  recordedAt: string | null;
  objectKey: string | null;
  byteSize: number | null;
  sha256: string | null;
  checksumVerified: boolean;
  restoreVerified: boolean;
  migrationHashes: string[];
  reason: string | null;
};

function backupFromFile(fileName: string): BackupRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join("docs/ops", fileName), "utf8")) as Record<string, unknown>;
    const download = parsed.downloadVerification as { ok?: boolean } | undefined;
    const hashes = Array.isArray(parsed.migrationHashes) ? parsed.migrationHashes.filter((item): item is string => typeof item === "string") : [];
    if (typeof parsed.sha256 !== "string" && typeof parsed.objectKey !== "string" && parsed.backupRecoverable == null) return null;
    return {
      id: fileName.replace(/\.json$/, ""),
      recordedAt: typeof parsed.at === "string" ? parsed.at : null,
      objectKey: typeof parsed.objectKey === "string" ? parsed.objectKey : typeof parsed.backupObject === "string" ? parsed.backupObject : null,
      byteSize: typeof parsed.byteSize === "number" ? parsed.byteSize : typeof parsed.backupBytes === "number" ? parsed.backupBytes : null,
      sha256: typeof parsed.sha256 === "string" ? parsed.sha256 : typeof parsed.backupSha256 === "string" ? parsed.backupSha256 : null,
      checksumVerified: download?.ok === true,
      restoreVerified: parsed.restoreVerified === true || parsed.backupRecoverable === true,
      migrationHashes: hashes,
      reason: typeof parsed.reason === "string" ? parsed.reason : null,
    };
  } catch {
    return null;
  }
}

export function listBackupRecords() {
  const names = readdirSync("docs/ops").filter((name) => name.endsWith(".json") && /backup|restore|evidence/i.test(name));
  return names.map(backupFromFile).filter((item): item is BackupRecord => item != null).slice(0, 12);
}

export async function loadUsers(query: Record<string, string | undefined>) {
  const window = pageWindow(Number(query.page));
  const q = (query.q ?? "").trim().slice(0, 80).replace(/[%_]/g, "");
  const pattern = q ? `%${q}%` : null;
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select id::text as id, supabase_user_id, display_name, timezone, created_at::text as created_at
    from app.user_profiles
    where (${pattern}::text is null or display_name ilike ${pattern} or supabase_user_id ilike ${pattern})
    order by created_at desc
    limit ${window.limit} offset ${window.offset}
  ` as { id: string; supabase_user_id: string; display_name: string | null; timezone: string | null; created_at: string }[];
  const count = await sql`select count(*)::int as n from app.user_profiles` as { n: number }[];
  const meta = await sql`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY} limit 1` as { value_json: unknown }[];
  return { window, total: Number(count[0]?.n ?? 0), admins: adminIdsFromJson(meta[0]?.value_json), profiles: rows };
}

export async function loadUser(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select id::text as id, supabase_user_id, display_name, timezone, locale, created_at::text as created_at
    from app.user_profiles where id = ${id}::uuid limit 1
  ` as { id: string; supabase_user_id: string; display_name: string | null; timezone: string | null; locale: string | null; created_at: string }[];
  return rows[0] ?? null;
}

export async function loadLogs(query: Record<string, string | undefined>) {
  const window = pageWindow(Number(query.page));
  const category = ["api", "job", "ingestion", "quota", "conflict", "security", "infrastructure"].includes(query.category ?? "") ? query.category! : null;
  const sql = neon(getPooledDatabaseUrl());
  const logs = await sql`
    select id::text as id, level, category, message, created_at::text as created_at
    from system.system_logs
    where (${category}::text is null or category = ${category})
    order by created_at desc
    limit ${window.limit} offset ${window.offset}
  ` as { id: string; level: string; category: string; message: string; created_at: string }[];
  const jobs = await sql`
    select id::text as id, status, error_message, started_at::text as started_at
    from system.job_runs
    order by started_at desc
    limit 20
  ` as { id: string; status: string; error_message: string | null; started_at: string }[];
  const usage = await sql`
    select count(*)::int as n from system.api_usage_daily
    where usage_date = to_char(now() at time zone 'utc', 'YYYY-MM-DD')
  ` as { n: number }[];
  const conflicts = await sql`select count(*)::int as n from ingestion.data_conflicts` as { n: number }[];
  return {
    window,
    logs: logs.map((row) => ({ ...row, message: redactOperationalText(row.message) })),
    jobs: jobs.map((row) => ({ ...row, error_message: row.error_message ? redactOperationalText(row.error_message) : null })),
    usageRowsToday: Number(usage[0]?.n ?? 0),
    conflicts: Number(conflicts[0]?.n ?? 0),
  };
}

export async function loadInfrastructure() {
  const summary = infrastructureSummary();
  const snapshot = await loadAdminSnapshot();
  const backups = listBackupRecords();
  const latest = backups.find((item) => item.id === "football-sync-backup-evidence") ?? backups[0] ?? null;
  return {
    summary,
    operational: operationalLines({
      news: snapshot.counts.news,
      schedules: snapshot.schedules,
      enabledSchedules: snapshot.enabledSchedules,
      cleanRestoreVerified: summary.cleanRestore.verified,
    }),
    sqlBytes: snapshot.sqlBytes,
    migrations: snapshot.migrationCount,
    expectedMigrations: snapshot.expectedMigrations,
    pendingMigration: snapshot.pendingMigration,
    backupFreshness: evidenceFreshness(latest?.recordedAt ?? summary.backup.recordedAt),
    capacityFreshness: evidenceFreshness(summary.capacity.measuredAt),
    recovery: recoveryPlan({
      checksumVerified: latest?.checksumVerified ?? summary.backup.checksumVerified,
      restoreVerified: latest?.restoreVerified ?? summary.backup.restoreVerified,
    }),
    productionExecution: "disabled" as const,
    scheduler: "not deployed" as const,
    worker: "not deployed" as const,
  };
}
