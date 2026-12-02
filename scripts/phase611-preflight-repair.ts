/**
 * Fail-closed preflight before Phase 6.1.1 primary club_profiles repair.
 * Compares live primary state to approved dry-run evidence.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  parseEndpointIdentity,
} from "../src/lib/db/test-branch";
import { evaluateStorageUsage } from "../src/lib/db/storage-budget";
import { resolveDatabaseEnvVar, resolveDatabaseRole } from "../src/lib/db/routing";

const APPROVED_HOST = "ep-blue-frog-bi1rmaxd.c-5.ap-southeast-1.aws.neon.tech";
const APPROVED_DB = "neondb";
const APPROVED_MISSING = 120;
const APPROVED_CLUBS = 120;

async function main() {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "test_gate", gate }, null, 2));
    process.exit(2);
  }

  const prodDirect = process.env.DATABASE_DIRECT_URL!.trim();
  const prodPooled = process.env.DATABASE_URL!.trim();
  const testDirect = process.env.TEST_DATABASE_DIRECT_URL!.trim();
  const restoreDirect = process.env.RESTORE_DATABASE_DIRECT_URL?.trim() ?? null;

  const prodId = parseEndpointIdentity(prodDirect);
  const pooledId = parseEndpointIdentity(prodPooled);
  const testId = parseEndpointIdentity(testDirect);
  const restoreId = restoreDirect ? parseEndpointIdentity(restoreDirect) : null;

  const dryRun = JSON.parse(
    await readFile(
      join(process.cwd(), "docs/ops/phase611-club-profiles-primary-dryrun.json"),
      "utf8",
    ),
  ) as {
    hostFingerprint: string;
    databaseName: string;
    counts: { missingProfiles: number; existingClubTeams: number };
  };

  const norm = (h: string) => h.replace("-pooler", "");
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];

  checks.push({
    name: "primary_host_matches_approved_dryrun",
    ok:
      norm(prodId.hostFingerprint) === norm(APPROVED_HOST) &&
      norm(prodId.hostFingerprint) === norm(dryRun.hostFingerprint),
    detail: prodId.hostFingerprint,
  });
  checks.push({
    name: "primary_database_name",
    ok: prodId.databaseName === APPROVED_DB && prodId.databaseName === dryRun.databaseName,
    detail: prodId.databaseName ?? undefined,
  });
  checks.push({
    name: "pooled_same_logical_primary",
    ok: norm(pooledId.hostFingerprint) === norm(prodId.hostFingerprint),
    detail: pooledId.hostFingerprint,
  });
  checks.push({
    name: "test_distinct_from_primary",
    ok: norm(testId.hostFingerprint) !== norm(prodId.hostFingerprint),
    detail: testId.hostFingerprint,
  });
  checks.push({
    name: "restore_distinct_when_configured",
    ok:
      !restoreId ||
      (norm(restoreId.hostFingerprint) !== norm(prodId.hostFingerprint) &&
        norm(restoreId.hostFingerprint) !== norm(testId.hostFingerprint)),
    detail: restoreId?.hostFingerprint ?? "not_configured",
  });
  checks.push({
    name: "routing_teams_core",
    ok: resolveDatabaseRole("teams") === "core",
    detail: resolveDatabaseEnvVar("core"),
  });
  checks.push({
    name: "routing_matches_matches",
    ok: resolveDatabaseRole("matches") === "matches",
    detail: resolveDatabaseEnvVar("matches"),
  });

  // Permanent safety: capture identities BEFORE any env mutation; do not rely on cache reset alone.
  const capturedBeforeProbe = {
    prodHost: prodId.hostFingerprint,
    testHost: testId.hostFingerprint,
  };

  const sql = postgres(prodDirect, {
    max: 1,
    idle_timeout: 15,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  try {
    const live = await sql`
      select
        current_database() as db,
        inet_server_addr()::text as addr,
        (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (
          select count(*)::int from core.teams t
          where t.team_kind = 'club' and t.is_archived = false
            and not exists (select 1 from core.club_profiles cp where cp.team_id = t.id)
        ) as missing,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null) as scored,
        pg_database_size(current_database())::bigint as bytes
    `;
    const row = live[0]!;
    const clubs = Number(row.clubs);
    const profiles = Number(row.profiles);
    const missing = Number(row.missing);
    const bytes = Number(row.bytes);

    checks.push({
      name: "live_database_name",
      ok: String(row.db) === APPROVED_DB,
      detail: String(row.db),
    });
    checks.push({
      name: "club_count_120",
      ok: clubs === APPROVED_CLUBS && clubs === dryRun.counts.existingClubTeams,
      detail: String(clubs),
    });
    checks.push({
      name: "missing_profiles_120",
      ok: missing === APPROVED_MISSING && missing === dryRun.counts.missingProfiles,
      detail: String(missing),
    });
    checks.push({
      name: "profiles_still_zero",
      ok: profiles === 0,
      detail: String(profiles),
    });

    const fk = await sql`
      select
        (select count(*)::int from core.competition_participants cp
          where not exists (select 1 from core.teams t where t.id = cp.team_id)) as orphan_participants,
        (select count(*)::int from matches.matches m
          where not exists (select 1 from core.teams t where t.id = m.home_team_id)
             or not exists (select 1 from core.teams t where t.id = m.away_team_id)) as matches_bad_team_fk,
        (select count(*)::int from (
           select slug from core.teams where team_kind = 'club' group by slug having count(*) > 1
         ) d) as dup_slug_groups
    `;

    checks.push({
      name: "fk_participants_ok",
      ok: Number(fk[0]?.orphan_participants ?? -1) === 0,
    });
    checks.push({
      name: "fk_matches_ok",
      ok: Number(fk[0]?.matches_bad_team_fk ?? -1) === 0,
    });
    checks.push({
      name: "no_duplicate_club_slugs",
      ok: Number(fk[0]?.dup_slug_groups ?? -1) === 0,
    });

    const storage = evaluateStorageUsage(
      bytes,
      Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824),
    );
    checks.push({
      name: "storage_budget_allows_repair",
      ok:
        storage.allowNonessentialIngestion === true &&
        storage.level !== "stop_nonessential_ingestion",
      detail: `${storage.percent}% level=${storage.level}`,
    });

    const ok = checks.every((c) => c.ok);
    console.log(
      JSON.stringify(
        {
          ok,
          capturedBeforeProbe,
          primary: {
            host: prodId.hostFingerprint,
            database: prodId.databaseName,
            clubs,
            profiles,
            missing,
            participants: Number(row.participants),
            stadiums: Number(row.stadiums),
            matches: Number(row.matches),
            scored: Number(row.scored),
            databaseBytes: bytes,
          },
          storage,
          checks,
        },
        null,
        2,
      ),
    );
    process.exit(ok ? 0 : 1);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
