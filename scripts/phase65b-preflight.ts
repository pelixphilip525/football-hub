/**
 * Read-only Phase 6.5B baseline, capacity, eligibility, and restore inventory.
 * Does not retrieve photographs or write production rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, projectCapacity } from "../src/lib/infrastructure/capacity";
import { evaluateNeonConsoleGate } from "../src/lib/football/copa-edition";
import { assertBackupsBucketPrivate } from "../src/lib/storage/backup-upload";
import { assertPhase65bApprovals } from "./phase65b/approvals";

const OPS = join(process.cwd(), "docs", "ops");
const PRIMARY_REFERENCE = 58_769_408;
const TEST_REFERENCE = 24_551_424;
const PRIMARY_CEILING = 2 * 1024 * 1024;
const TEST_CEILING = 3 * 1024 * 1024;

async function main() {
  const approvals = assertPhase65bApprovals();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(process.env.RESTORE_DATABASE_DIRECT_URL!).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) throw new Error("obsolete endpoint");
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) throw new Error("unexpected database endpoint");
  assertBackupsBucketPrivate();
  const featured = JSON.parse(await readFile(join(OPS, "phase63c4c-player-completeness.json"), "utf8")) as { featuredClubCoverage: Array<{ slug: string }> };
  const featuredSlugs = featured.featuredClubCoverage.slice(0, 30).map((row) => row.slug);
  const priorConsole = JSON.parse(await readFile(join(OPS, "phase65a1r-infrastructure-evidence.json"), "utf8")) as {
    console: { capturedAt: string; suppliedAt: string; observed: { plan: string; monthlySubscriptionUsd: number; storageAllowance: string; computeAllowanceHours: number; branchAllowance: number; branchCount: number; branches: Array<{ name: string; computeHours: number }> } };
  };
  const consoleFresh = priorConsole.console.capturedAt === "2026-12-04";
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const row = await primary.sql.begin("READ ONLY", async (tx) => {
      await tx.unsafe("set local statement_timeout = '90s'");
      const counts = await tx`
        select
          (select count(*)::int from core.countries) as countries,
          (select count(*)::int from core.regions) as regions,
          (select count(*)::int from core.competitions) as competitions,
          (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
          (select count(*)::int from core.seasons) as core_seasons,
          (select count(*)::int from core.competition_seasons) as competition_seasons,
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select count(*)::int from core.club_profiles) as club_profiles,
          (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
          (select count(*)::int from core.national_team_profiles) as national_profiles,
          (select count(*)::int from core.stadiums) as stadiums,
          (select count(*)::int from core.competition_participants) as participants,
          (select count(*)::int from matches.matches) as matches,
          (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
          (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
          (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
          (select count(*)::int from core.players) as players,
          (select count(*)::int from core.coaches) as coaches,
          (select count(*)::int from ingestion.external_entity_ids) as external_ids,
          (select count(*)::int from ingestion.source_provenance) as provenance,
          (select count(*)::int from core.media_assets) as media_assets,
          (select count(*)::int from core.entity_media) as entity_media,
          (select count(*)::int from core.media_assets where media_category = 'player_photo') as player_photos,
          (select count(*)::int from information_schema.tables
            where table_schema in ('app','core','matches','statistics','history','ingestion','system')
              and table_type = 'BASE TABLE') as application_tables,
          (select pg_database_size(current_database())::bigint) as database_bytes
      `;
      const coverage = await tx`
        select
          (select count(*)::int from core.players) as players,
          (select count(*)::int from core.players where date_of_birth is not null) as date_of_birth,
          (select count(*)::int from core.players where place_of_birth is not null) as birthplace,
          (select count(*)::int from core.players p where exists (select 1 from core.player_nationalities n where n.player_id = p.id)) as nationality,
          (select count(*)::int from core.players p where exists (select 1 from core.player_positions n where n.player_id = p.id)) as position,
          (select count(*)::int from core.players where height_cm is not null) as height,
          (select count(*)::int from core.players p where exists (select 1 from ingestion.entity_aliases a where a.canonical_entity_id = p.entity_id)) as aliases,
          (select count(*)::int from core.players p where exists (
            select 1 from ingestion.external_entity_ids e
            where e.canonical_entity_id = p.entity_id and e.provider_code in ('football_data', 'api_football')
          )) as provider_id,
          (select count(*)::int from core.players p where exists (
            select 1 from ingestion.external_entity_ids e
            where e.canonical_entity_id = p.entity_id and e.provider_code = 'wikidata'
          )) as wikidata
      `;
      const eligible = await tx`
        select count(distinct p.id)::int as players,
          count(distinct p.id) filter (where p.date_of_birth is not null)::int as with_dob,
          count(distinct p.id) filter (where exists (select 1 from core.player_nationalities n where n.player_id = p.id))::int as with_nationality,
          count(distinct p.id) filter (where p.place_of_birth is not null)::int as with_birthplace,
          count(distinct t.slug)::int as clubs
        from core.players p
        join core.player_season_memberships m on m.player_id = p.id
        join core.teams t on t.id = m.team_id
        where t.slug = any(${featuredSlugs})
          and exists (
            select 1 from ingestion.external_entity_ids e
            where e.canonical_entity_id = p.entity_id and e.provider_code in ('football_data', 'api_football')
          )
      `;
      const digests = await tx`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(
            m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
            ',' order by m.id), ''), 'UTF8')), 'hex')
            from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content,
          (select encode(sha256(convert_to(coalesce(string_agg(provider_code || ':' || entity_kind || ':' || external_id || ':' || canonical_entity_id::text, ',' order by provider_code, entity_kind, external_id), ''), 'UTF8')), 'hex') from ingestion.external_entity_ids) as mappings,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text || ':' || content_hash, ',' order by id), ''), 'UTF8')), 'hex') from core.media_assets) as media_content
      `;
      return { counts: counts[0], coverage: coverage[0], eligible: eligible[0], digests: digests[0] };
    });
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    const restore = (await import("postgres")).default(process.env.RESTORE_DATABASE_DIRECT_URL!, { max: 1, connect_timeout: 60, onnotice: () => undefined });
    const restoreDbs = await restore`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database where datistemplate = false`;
    await restore.end({ timeout: 5 });
    const primaryDbs = await primary.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database where datistemplate = false`;
    const testDbs = await test.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database where datistemplate = false`;
    const inventory = dedupeInventory([
      ...primaryDbs.map((item) => ({ endpoint: "primary", name: item.name, bytes: Number(item.bytes) })),
      ...testDbs.map((item) => ({ endpoint: "test", name: item.name, bytes: Number(item.bytes) })),
      ...restoreDbs.map((item) => ({ endpoint: "restore", name: item.name, bytes: Number(item.bytes) })),
    ]);
    const counts = row.counts as Record<string, number>;
    const primarySql = Number(counts.database_bytes);
    const testSql = Number(testSize[0]?.bytes);
    const primaryGrowth = Math.max(0, primarySql - PRIMARY_REFERENCE);
    const testGrowth = Math.max(0, testSql - TEST_REFERENCE);
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: Math.max(0, PRIMARY_CEILING - primaryGrowth) + Math.max(0, TEST_CEILING - testGrowth),
      projectedRestoreBytes: 0,
    });
    const branchCompute = Object.fromEntries(priorConsole.console.observed.branches.map((item) => [item.name, item.computeHours]));
    const consoleGate = evaluateNeonConsoleGate({
      planName: priorConsole.console.observed.plan,
      monthlyUsd: priorConsole.console.observed.monthlySubscriptionUsd,
      storageAllowance: priorConsole.console.observed.storageAllowance,
      computeLimitHours: priorConsole.console.observed.computeAllowanceHours,
      branchLimit: priorConsole.console.observed.branchAllowance,
      branchCount: priorConsole.console.observed.branchCount,
      productionComputeHours: branchCompute.production ?? Number.NaN,
      testComputeHours: branchCompute["phase3-migration-test"] ?? Number.NaN,
      restoreComputeHours: branchCompute["phase53-restore-verify"] ?? Number.NaN,
      stressedReserveBytes: projection.stressedReserveBytes,
    });
    const expected: Record<string, number> = {
      countries: 27, regions: 2, competitions: 18, active_competitions: 17, core_seasons: 16,
      competition_seasons: 78, clubs: 404, club_profiles: 404, national_teams: 66, national_profiles: 66,
      stadiums: 224, participants: 1480, matches: 17787, scored: 17052, extra_time: 44, shootouts: 36,
      players: 951, coaches: 68, external_ids: 19807, provenance: 20026, media_assets: 11, entity_media: 11,
      player_photos: 0, application_tables: 78,
    };
    const baselineOk = Object.entries(expected).every(([key, value]) => Number(counts[key]) === value)
      && Number(counts.matches) - Number(counts.scored) === 735
      && primarySql === PRIMARY_REFERENCE;
    const productionAllowed = baselineOk && projection.accepted && consoleFresh && consoleGate.ok;
    await writeFile(join(OPS, "phase65b-infrastructure-evidence.json"), JSON.stringify({
      phase: "6.5b", at: new Date().toISOString(), approvals, targets: { primaryHost, testHost, restoreHost },
      counts: { ...counts, missing_regulation: Number(counts.matches) - Number(counts.scored), database_bytes: primarySql },
      digests: row.digests, testSqlBytes: testSql, baselineOk, consoleFresh, consoleReusedFrom: "docs/ops/phase65a1r-infrastructure-evidence.json",
      consoleSuppliedAt: priorConsole.console.suppliedAt, r2Usage: "unavailable", r2UsageInterpretedAsZero: false, backupsBucketPrivate: true,
      existingBackup: { objectKey: "postgres/2026-12-04/phase65a-football-branding.dump", bytes: 8193352, sha256: "c59307d6fbd4b3fb37791ddaa62ecfb594eafaf51f69bd9d141a5c8bce4364df", backupRecoverable: true, restoredAgain: false },
    }, null, 2));
    await writeFile(join(OPS, "phase65b-capacity-evidence.json"), JSON.stringify({
      phase: "6.5b", inventoryBytes: inventory.totalBytes, primarySql, testSql, primaryGrowth, testGrowth,
      remainingPrimary: PRIMARY_CEILING - primaryGrowth, remainingTest: TEST_CEILING - testGrowth,
      projection, consoleGate, productionAllowed, newRestoreDatabases: 0,
    }, null, 2));
    await writeFile(join(OPS, "phase65b-identity-field-coverage.json"), JSON.stringify({
      phase: "6.5b", inspectedPlayers: 951, allPlayers: row.coverage, eligible: row.eligible,
      featuredClubs: featuredSlugs.length,
      note: "Membership rows are observations. They are not a verified current squad.",
    }, null, 2));
    await writeFile(join(OPS, "phase65b-player-eligibility.json"), JSON.stringify({
      phase: "6.5b", featuredClubs: featuredSlugs.length, eligible: row.eligible,
      restriction: "Featured-club observation plus a football_data or api_football identifier. No new players are created.",
    }, null, 2));
    const classify = (name: string) => {
      if (name === "football_hub_phase65a_branding_restore") return "latest_verified_branding_restore";
      if (name === "football_hub_phase64d2c2_copa_america_restore") return "verified_copa_america_restore";
      if (name === "neondb" || name === "postgres") return "system_or_branch_default";
      if (name.startsWith("football_hub_")) return "older_or_unclassified_restore";
      return "unknown";
    };
    await writeFile(join(OPS, "phase65b-restore-retention-assessment.json"), JSON.stringify({
      phase: "6.5b", deletionExecuted: false, r2DeletionExecuted: false,
      databases: restoreDbs.map((item) => ({ name: item.name, bytes: Number(item.bytes), classification: classify(item.name) })),
      proposal: "Keep the branding restore and the Copa América restore. Any later cleanup of older restore databases needs a separate owner token. This phase deletes nothing.",
    }, null, 2));
    console.log(JSON.stringify({
      ok: baselineOk, productionAllowed, inventoryBytes: inventory.totalBytes,
      stressedReserveBytes: projection.stressedReserveBytes, eligible: row.eligible, coverage: row.coverage,
    }));
    if (!productionAllowed) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "preflight_failed";
  console.log(JSON.stringify({ ok: false, message: message.slice(0, 400) }));
  process.exit(1);
});
