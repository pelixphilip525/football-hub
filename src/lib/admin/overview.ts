import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { adminIdsFromJson, ADMIN_META_KEY } from "@/lib/admin/access";
import { getEnvHealthSummary, hasR2Config } from "@/lib/env";
import { getSupabaseConfigStatus } from "@/lib/auth/config";
import { PLAYER_COACH_CAPABILITY_MATRIX } from "@/lib/ingestion/provider-capabilities";
import { getPooledDatabaseUrl } from "@/lib/db/urls";

export const PRE_MIGRATION_BACKUP_SHA256 = "39342d96fc78eb7ae1c5eda68542260306dc53eebe76e652e5987bd14d80bab6";
export const POST_IMPORT_BACKUP_SHA256 = "3bf3907d23d02374e3b4657aa6591e0c437904a8a780f9b655b019768835dbf3";
export const POST_REPAIR_BACKUP_SHA256 = "6a767b85bb75b8a3cf12bc34f529e861b0801e840fd386be242b9823387987d9";

export type CountState = { state: "stored" | "unsupported" | "unavailable"; value: number | null };

type Cache = { at: number; value: AdminSnapshot };
let cache: Cache | null = null;
const TTL = 60_000;

export type AdminSnapshot = {
  counts: Record<string, CountState>;
  sqlBytes: number | null;
  migrationCount: number | null;
  expectedMigrations: number;
  pendingMigration: string | null;
  jobs: { status: string; count: number }[];
  latestSuccess: string | null;
  providers: { provider: string; enabledSlots: number; recordedSlots: number }[];
  conflicts: number | null;
  mediaAssets: number | null;
  profiles: number | null;
  schedules: CountState;
  enabledSchedules: number | null;
  adminCount: number | null;
  mediaAuthor: boolean;
  mediaLicenseUrl: boolean;
  credentialCooldown: boolean;
  credentialLastSuccess: boolean;
};

function asCount(value: unknown): CountState {
  const number = Number(value);
  return Number.isFinite(number) ? { state: "stored", value: number } : { state: "unavailable", value: null };
}

function journalEntries() {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
  return journal.entries;
}

export function readBackupEvidence() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/football-sync-backup-evidence.json", "utf8")) as {
      at?: string;
      byteSize?: number;
      backupRecoverable?: boolean;
      restoreVerified?: boolean;
      downloadVerification?: { ok?: boolean };
    };
    return {
      recordedAt: file.at ?? null,
      byteSize: typeof file.byteSize === "number" ? file.byteSize : null,
      checksumVerified: file.downloadVerification?.ok === true,
      restoreVerified: file.restoreVerified === true || file.backupRecoverable === true,
    };
  } catch {
    return { recordedAt: null, byteSize: null, checksumVerified: false, restoreVerified: false };
  }
}

export function readCleanRestoreEvidence() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/phase16a2-clean-restore-evidence.json", "utf8")) as {
      dumpSha256?: string;
      cleanRestoreVerified?: boolean;
    };
    const sha256 = file.dumpSha256 === PRE_MIGRATION_BACKUP_SHA256 ? file.dumpSha256 : null;
    return { sha256, verified: file.cleanRestoreVerified === true && sha256 != null, schema: "pre-migration" as const };
  } catch {
    return { sha256: null, verified: false, schema: "pre-migration" as const };
  }
}

export function readPostMigrationBackupPlan() {
  try {
    const plan = JSON.parse(readFileSync("docs/ops/phase16a2-post-migration-backup-plan.json", "utf8")) as {
      approved?: boolean;
      backupTaken?: boolean;
    };
    const evidence = JSON.parse(readFileSync("docs/ops/phase16a3-backup-evidence.json", "utf8")) as {
      sha256?: string;
      downloadChecksumMatches?: boolean;
      restoreValidated?: boolean;
    };
    const checksumVerified = evidence.downloadChecksumMatches === true && typeof evidence.sha256 === "string";
    const clean = readPostMigrationCleanRestore();
    return {
      approved: plan.approved === true,
      taken: plan.backupTaken === true || checksumVerified,
      sha256: checksumVerified ? evidence.sha256! : null,
      restoreValidated: clean.verified && evidence.sha256 === "01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f",
      restoreDatabase: clean.database,
    };
  } catch {
    return { approved: false, taken: false, sha256: null, restoreValidated: false, restoreDatabase: null };
  }
}

export function readPostImportRecovery() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/phase16a5-clean-restore-evidence.json", "utf8")) as {
      cleanRestoreVerified?: boolean;
      restoreErrors?: number;
      dumpSha256?: string;
      database?: string;
      serverAddr?: string;
      matches?: number;
      applicationTables?: number;
      foreignKeys?: number;
      invalidForeignKeys?: number;
      administrators?: number;
    };
    const verified = file.cleanRestoreVerified === true
      && file.restoreErrors === 0
      && file.dumpSha256 === POST_IMPORT_BACKUP_SHA256
      && file.database === "football_hub_postimport_20261212"
      && file.matches === 18071
      && file.applicationTables === 81
      && file.foreignKeys === 117
      && file.invalidForeignKeys === 0
      && file.administrators === 1
      && typeof file.serverAddr === "string"
      && file.serverAddr.startsWith("127.0.0.1");
    return {
      sha256: verified ? POST_IMPORT_BACKUP_SHA256 : null,
      verified,
      database: verified ? "football_hub_postimport_20261212" : null,
    };
  } catch {
    return { sha256: null, verified: false, database: null };
  }
}

export function readPostRepairRecovery() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/phase16a6-clean-restore-evidence.json", "utf8")) as {
      cleanRestoreVerified?: boolean;
      restoreErrors?: number;
      dumpSha256?: string;
      database?: string;
      serverAddr?: string;
      matches?: number;
      officialStandings?: number;
      applicationTables?: number;
    };
    const verified = file.cleanRestoreVerified === true
      && file.restoreErrors === 0
      && file.dumpSha256 === POST_REPAIR_BACKUP_SHA256
      && file.database === "football_hub_postrepair_20261212"
      && file.matches === 18072
      && file.officialStandings === 8
      && file.applicationTables === 81
      && typeof file.serverAddr === "string"
      && file.serverAddr.startsWith("127.0.0.1");
    return {
      sha256: verified ? POST_REPAIR_BACKUP_SHA256 : null,
      verified,
      database: verified ? "football_hub_postrepair_20261212" : null,
    };
  } catch {
    return { sha256: null, verified: false, database: null };
  }
}

export function readCapacityEvidence() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/football-sync-capacity.json", "utf8")) as { measuredAt?: string; accepted?: boolean };
    return { measuredAt: file.measuredAt ?? null, accepted: file.accepted === true, liveQuota: false };
  } catch {
    return { measuredAt: null, accepted: false, liveQuota: false };
  }
}

export async function loadAdminSnapshot(): Promise<AdminSnapshot> {
  if (cache && Date.now() - cache.at < TTL) return cache.value;
  const journal = journalEntries();
  const expectedMigrations = journal.length;
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select
      (select count(*)::int from core.countries) as countries,
      (select count(*)::int from core.regions) as regions,
      (select count(*)::int from core.competitions where is_archived = false) as competitions,
      (select count(*)::int from core.seasons) as seasons,
      (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
      (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false) as nations,
      (select count(*)::int from core.players where is_archived = false) as players,
      (select count(*)::int from core.coaches where is_archived = false) as coaches,
      (select count(*)::int from core.stadiums where is_archived = false) as stadiums,
      (select count(*)::int from matches.matches) as matches,
      (select count(*)::int from matches.match_events) as events,
      (select count(*)::int from matches.match_lineups) as lineups,
      (select count(*)::int from statistics.standings) as standings,
      (select count(*)::int from statistics.player_season_statistics) as player_stats,
      (select count(*)::int from statistics.coach_season_statistics) as coach_stats,
      (select count(*)::int from history.transfers) as transfers,
      (select count(*)::int from history.awards) as awards,
      (select count(*)::int from history.trophies) as trophies,
      (select count(*)::int from history.historical_milestones) as milestones,
      (select count(*)::int from history.rivalries) as rivalries,
      (select count(*)::int from history.competition_champions) as champions,
      (select count(*)::int from core.media_assets) as media,
      (select count(*)::int from ingestion.data_conflicts) as conflicts,
      (select count(*)::int from app.user_profiles) as profiles,
      pg_database_size(current_database())::text as sql_bytes,
      (select count(*)::int from drizzle.__drizzle_migrations) as migrations,
      to_regclass('history.news_articles')::text as news
  ` as Record<string, unknown>[];
  const row = rows[0];
  if (!row) throw new Error("System counts were not returned");
  const jobs = await sql`select status, count(*)::int as count from system.sync_jobs group by status order by status` as { status: string; count: number }[];
  const providers = await sql`
    select provider_code as provider,
      count(*) filter (where is_enabled)::int as enabled_slots,
      count(*)::int as recorded_slots
    from system.api_credential_refs
    group by provider_code
    order by provider_code
  ` as { provider: string; enabled_slots: number; recorded_slots: number }[];
  const success = await sql`
    select max(finished_at)::text as at from system.job_runs where status in ('succeeded', 'success', 'completed')
  ` as { at: string | null }[];
  const counts: Record<string, CountState> = {
    countries: asCount(row.countries),
    regions: asCount(row.regions),
    competitions: asCount(row.competitions),
    seasons: asCount(row.seasons),
    clubs: asCount(row.clubs),
    nations: asCount(row.nations),
    players: asCount(row.players),
    coaches: asCount(row.coaches),
    stadiums: asCount(row.stadiums),
    matches: asCount(row.matches),
    events: asCount(row.events),
    lineups: asCount(row.lineups),
    standings: asCount(row.standings),
    playerStats: asCount(row.player_stats),
    coachStats: asCount(row.coach_stats),
    transfers: asCount(row.transfers),
    awards: asCount(row.awards),
    trophies: asCount(row.trophies),
    milestones: asCount(row.milestones),
    rivalries: asCount(row.rivalries),
    champions: asCount(row.champions),
    news: row.news ? asCount((await sql`select count(*)::int as n from history.news_articles` as { n: number }[])[0]?.n) : { state: "unsupported", value: null },
  };
  const scheduleName = await sql`select to_regclass('system.collection_schedules')::text as name` as { name: string | null }[];
  const scheduleRows = scheduleName[0]?.name
    ? await sql`select count(*)::int as n, count(*) filter (where enabled)::int as enabled from system.collection_schedules` as { n: number; enabled: number }[]
    : null;
  const columns = await sql`
    select column_name from information_schema.columns
    where (table_schema = 'core' and table_name = 'media_assets' and column_name in ('author', 'license_url'))
      or (table_schema = 'system' and table_name = 'api_credential_refs' and column_name in ('cooldown_until', 'last_success_at'))
  ` as { column_name: string }[];
  const columnNames = new Set(columns.map((item) => item.column_name));
  const adminRows = await sql`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}` as { value_json: unknown }[];
  const value: AdminSnapshot = {
    counts,
    sqlBytes: Number.isFinite(Number(row.sql_bytes)) ? Number(row.sql_bytes) : null,
    migrationCount: Number.isFinite(Number(row.migrations)) ? Number(row.migrations) : null,
    expectedMigrations,
    pendingMigration: Number(row.migrations) < expectedMigrations ? journal[Number(row.migrations)]?.tag ?? "pending" : null,
    jobs: jobs.map((job) => ({ status: job.status, count: job.count })),
    latestSuccess: success[0]?.at ?? null,
    providers: providers.map((item) => ({ provider: item.provider, enabledSlots: item.enabled_slots, recordedSlots: item.recorded_slots })),
    conflicts: Number.isFinite(Number(row.conflicts)) ? Number(row.conflicts) : null,
    mediaAssets: Number.isFinite(Number(row.media)) ? Number(row.media) : null,
    profiles: Number.isFinite(Number(row.profiles)) ? Number(row.profiles) : null,
    schedules: scheduleRows ? asCount(scheduleRows[0]?.n) : { state: "unsupported", value: null },
    enabledSchedules: scheduleRows ? Number(scheduleRows[0]?.enabled ?? 0) : null,
    adminCount: adminRows[0] ? adminIdsFromJson(adminRows[0].value_json).length : 0,
    mediaAuthor: columnNames.has("author"),
    mediaLicenseUrl: columnNames.has("license_url"),
    credentialCooldown: columnNames.has("cooldown_until"),
    credentialLastSuccess: columnNames.has("last_success_at"),
  };
  cache = { at: Date.now(), value };
  return value;
}

export function infrastructureSummary() {
  const env = getEnvHealthSummary();
  const supabase = getSupabaseConfigStatus();
  return {
    databaseConfigured: env.databases.pooled && env.databases.direct,
    supabaseConfigured: supabase.configured,
    r2Configured: hasR2Config(),
    syncEnabled: env.syncEnabled,
    credentialSlots: env.credentials.totalConfigured,
    apiFootballSlots: env.credentials.apiFootballSlots,
    footballDataSlots: env.credentials.footballDataSlots,
    backup: readBackupEvidence(),
    cleanRestore: readCleanRestoreEvidence(),
    postMigrationBackup: readPostMigrationBackupPlan(),
    postImportRecovery: readPostImportRecovery(),
    postRepairRecovery: readPostRepairRecovery(),
    capacity: readCapacityEvidence(),
    capabilities: PLAYER_COACH_CAPABILITY_MATRIX.map((row) => ({ provider: row.provider, operation: row.operation, status: row.status })),
  };
}

export function operationalLines(input: {
  news?: CountState;
  schedules?: CountState;
  enabledSchedules: number | null;
  cleanRestoreVerified: boolean;
}) {
  const newsStored = input.news?.state === "stored";
  const schedulesStored = input.schedules?.state === "stored";
  return [
    { name: "Current-season synchronization", state: "dry-run", detail: "Implemented. Apply stays behind an owner token and is not running." },
    { name: "Live score collection", state: "disabled", detail: "No live collector is running." },
    { name: "Transfer collection", state: "dry-run", detail: "Collector exists and defaults to dry-run. Zero transfers are stored." },
    { name: "News collection", state: "disabled", detail: newsStored ? `Article storage is available. ${input.news?.value ?? 0} articles are stored. The collector is disabled.` : "Article storage was not confirmed on this database." },
    { name: "Historical collection", state: "disabled", detail: "Past imports are complete. No historical collector is running." },
    { name: "Media collection", state: "completed", detail: "Portrait recovery batches are closed. No media collector is running." },
    { name: "Scheduled jobs", state: "disabled", detail: schedulesStored ? `Schedule storage is available. ${input.schedules?.value ?? 0} schedules are stored and ${input.enabledSchedules ?? 0} are enabled. The scheduler is not running.` : "Schedule storage was not confirmed on this database." },
    { name: "Backup verification", state: input.cleanRestoreVerified ? "clean-restore-verified" : "checksum-verified", detail: backupVerificationDetail(input.cleanRestoreVerified) },
  ];
}

export function blockerLines(input: { pendingMigration: string | null; postMigrationBackupTaken: boolean; officialStandings?: number | null }) {
  const standings = input.officialStandings ?? 0;
  const lines = [
    standings > 0
      ? `${standings} official standings tables are stored. Events, lineups, player statistics, coach statistics, transfers, awards, trophies, and rivalries have zero stored rows.`
      : "Events, lineups, official standings, player statistics, coach statistics, transfers, awards, trophies, and rivalries have zero stored rows.",
    "Club crests, competition logos, coach portraits, and stadium photographs are not stored.",
    "Duplicate entity review is not finished. Observed memberships are not confirmed current clubs.",
    "Collection, workers, and the scheduler stay disabled.",
  ];
  if (input.pendingMigration) lines.unshift(`Pending migration ${input.pendingMigration}.`);
  const post = readPostMigrationBackupPlan();
  if (!input.postMigrationBackupTaken && !post.taken) lines.push("A backup of the production schema after migrations 0002 and 0003 has not been taken.");
  else if (!post.restoreValidated) lines.push("The post-migration dump is checksum-verified and has not been restored.");
  return lines;
}

function readPostMigrationCleanRestore() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/phase16a3-clean-restore-evidence.json", "utf8")) as {
      cleanRestoreVerified?: boolean;
      restoreErrors?: number;
      dumpSha256?: string;
      database?: string;
      serverAddr?: string;
    };
    const verified = file.cleanRestoreVerified === true
      && file.restoreErrors === 0
      && file.dumpSha256 === "01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f"
      && file.database === "football_hub_postmigration_20261212"
      && typeof file.serverAddr === "string"
      && file.serverAddr.startsWith("127.0.0.1");
    return { verified, database: verified ? "football_hub_postmigration_20261212" : null };
  } catch {
    return { verified: false, database: null };
  }
}

function backupVerificationDetail(cleanRestoreVerified: boolean) {
  const post = readPostMigrationBackupPlan();
  if (!cleanRestoreVerified) return "The pre-migration dump is not recorded as clean-restore-verified.";
  if (post.restoreValidated && post.restoreDatabase) {
    const imported = readPostImportRecovery();
    const postImport = imported.verified && imported.database
      ? ` Post-import dump ${imported.sha256} is clean-restore-verified in ${imported.database}.`
      : "";
    const repaired = readPostRepairRecovery();
    const postRepair = repaired.verified && repaired.database
      ? ` Post-repair dump ${repaired.sha256} is clean-restore-verified in ${repaired.database}.`
      : "";
    return `Pre-migration dump ${PRE_MIGRATION_BACKUP_SHA256} is clean-restore-verified in football_hub_restore_20261212. Post-migration dump ${post.sha256} is clean-restore-verified in ${post.restoreDatabase}.${postImport}${postRepair}`;
  }
  if (post.sha256) {
    return `Pre-migration dump ${PRE_MIGRATION_BACKUP_SHA256} is clean-restore-verified. Post-migration dump ${post.sha256} is checksum-verified and has not been restored.`;
  }
  return `Pre-migration dump ${PRE_MIGRATION_BACKUP_SHA256} is clean-restore-verified. The production schema after migrations 0002 and 0003 has not been backed up.`;
}
