/**
 * Phase 6.4D.2C.1 read-only audit, SQL inventory and restore capacity gate.
 * Does not write football rows and does not create a database.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assessTournamentScores } from "../src/lib/football/tournament-scores";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { venueNeutrality } from "../src/lib/football/venue-neutrality";
import {
  DECIMAL_GB_BYTES,
  binaryMebibytes,
  decimalMegabytes,
  dedupeInventory,
  projectCapacity,
  type InventoryRow,
} from "../src/lib/infrastructure/capacity";
import { assertBackupsBucketPrivate, downloadBackupObject, headBackupObject } from "../src/lib/storage/backup-upload";
import { assertAllPhase64d2c1Approvals } from "./phase64d2c1/approvals";
import { EDITIONS } from "./phase64d2b/editions";
import {
  BACKUP,
  CLEANUP_CANDIDATES,
  EXPECTED,
  MAX_PROJECTED_RESTORE_BYTES,
  MAX_TEST_SQL_BYTES,
  PAGE_DRIFT_BYTES,
  PHASE,
  RESTORE_DATABASE,
} from "./phase64d2c1/scope";

const OPS = join(process.cwd(), "docs", "ops");

type DbRow = { name: string; bytes: number; allowConn: boolean };

async function listDatabases(sql: postgres.Sql): Promise<DbRow[]> {
  const rows = await sql`
    select datname::text as name, pg_database_size(datname)::bigint as bytes, datallowconn as allow_conn
    from pg_database
    order by datname
  `;
  return rows.map((row) => ({
    name: String(row.name),
    bytes: Number(row.bytes),
    allowConn: Boolean(row.allow_conn),
  }));
}

function classify(endpoint: "primary" | "test" | "restore", name: string) {
  if (name === "template0" || name === "template1" || name === "postgres") return "system";
  if (endpoint === "primary" && name === "neondb") return "primary_production";
  if (endpoint === "test" && name === "neondb") return "test";
  if (endpoint === "restore" && name === "neondb") return "restore_branch_default";
  if (name === "football_hub_phase64d1f_finalized_restore") return "latest_verified_restore_before_this_phase";
  if (name === "football_hub_phase64b_secondary_restore") return "incomplete_restore";
  if (CLEANUP_CANDIDATES.some((candidate) => candidate.name === name)) return "older_verified_restore";
  if (name.startsWith("football_hub_")) return "unassociated_restore";
  return "unknown";
}

async function main() {
  const approvals = assertAllPhase64d2c1Approvals();
  const { primary, test } = openPrimaryAndTestTargets();
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  const testPooledUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!restoreUrl || !testPooledUrl) throw new Error("restore or pooled TEST url missing");
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(restoreUrl).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) {
    throw new Error("obsolete endpoint");
  }
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  const restore = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  const pooled = postgres(testPooledUrl, { max: 1, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  try {
    const testDirect = await test.sql`select current_database() as db`;
    const pooledDb = await pooled`select current_database() as db`;
    const counts = await primary.sql`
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
        (select count(*)::int from matches.matches) - (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as without_regulation,
        (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
        (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_positions) as positions,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.coach_nationalities) as coach_nationalities,
        (select count(*)::int from core.player_season_memberships) as memberships,
        (select count(*)::int from core.coach_appointments) as appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type = 'BASE TABLE') as application_tables,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const actual = counts[0] as Record<string, number>;
    const expected: Record<string, number> = {
      countries: EXPECTED.countries,
      regions: EXPECTED.regions,
      competitions: EXPECTED.competitions,
      active_competitions: EXPECTED.activeCompetitions,
      core_seasons: EXPECTED.coreSeasons,
      competition_seasons: EXPECTED.competitionSeasons,
      clubs: EXPECTED.clubs,
      club_profiles: EXPECTED.clubProfiles,
      national_teams: EXPECTED.nationalTeams,
      national_profiles: EXPECTED.nationalProfiles,
      stadiums: EXPECTED.stadiums,
      participants: EXPECTED.participants,
      matches: EXPECTED.matches,
      scored: EXPECTED.fullTimeScores,
      without_regulation: EXPECTED.fixturesWithoutRegulation,
      extra_time: EXPECTED.extraTime,
      shootouts: EXPECTED.shootouts,
      players: EXPECTED.players,
      coaches: EXPECTED.coaches,
      positions: EXPECTED.positions,
      player_nationalities: EXPECTED.playerNationalities,
      coach_nationalities: EXPECTED.coachNationalities,
      memberships: EXPECTED.memberships,
      appointments: EXPECTED.appointments,
      external_ids: EXPECTED.externalIds,
      provenance: EXPECTED.provenance,
      open_conflicts: EXPECTED.openConflicts,
      resolved_conflicts: EXPECTED.resolvedConflicts,
      application_tables: EXPECTED.applicationTables,
    };
    const footballDiffs = Object.entries(expected)
      .filter(([key, value]) => Number(actual[key]) !== value)
      .map(([key, value]) => ({ field: key, expected: value, actual: Number(actual[key]) }));
    const primarySqlBytes = Number(actual.database_bytes);
    const sqlDrift = primarySqlBytes - EXPECTED.primarySqlBytes;
    const digests = await primary.sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national') as national_teams,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
    `;
    const [primaryDbs, testDbs, restoreDbs] = await Promise.all([
      listDatabases(primary.sql),
      listDatabases(test.sql),
      listDatabases(restore),
    ]);
    const described = [
      ...primaryDbs.map((row) => ({ endpoint: "primary", ...row, classification: classify("primary", row.name) })),
      ...testDbs.map((row) => ({ endpoint: "test", ...row, classification: classify("test", row.name) })),
      ...restoreDbs.map((row) => ({ endpoint: "restore", ...row, classification: classify("restore", row.name) })),
    ];
    const inventory = dedupeInventory(described satisfies InventoryRow[]);
    const activity = await restore`
      select datname::text as name, count(*)::int as connections
      from pg_stat_activity
      where datname is not null
      group by datname
      order by datname
    `;
    const targetExists = restoreDbs.some((row) => row.name === RESTORE_DATABASE);
    const restoreWithinCeiling = primarySqlBytes <= MAX_PROJECTED_RESTORE_BYTES && !targetExists;
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: MAX_TEST_SQL_BYTES,
      projectedRestoreBytes: primarySqlBytes,
    });
    const priorPlanning = 553_304_064 + 5 * 1024 * 1024 + 5 * 1024 * 1024;
    const priorGrowthOnlyStress = 553_304_064 + Math.round(1.5 * (5 * 1024 * 1024 + 5 * 1024 * 1024));
    const correctedPrior = projectCapacity({
      inventoryBytes: 553_304_064,
      authorizedGrowthBytes: 5 * 1024 * 1024 + 5 * 1024 * 1024,
      projectedRestoreBytes: 0,
    });
    const historicalComputeHours = 3.65;
    const estimatedAdditionalHours = Number((1.532 + ((629 + 180) / 3600) * 2).toFixed(3));
    const estimatedRemainingHours = Number((100 - historicalComputeHours - estimatedAdditionalHours).toFixed(3));
    assertBackupsBucketPrivate();
    const backupHeads: Array<{ key: string; exists: boolean; bytes: number | null }> = [];
    for (const candidate of CLEANUP_CANDIDATES) {
      try {
        const head = await headBackupObject(candidate.objectKey);
        backupHeads.push({ key: candidate.objectKey, exists: true, bytes: head.ContentLength ?? null });
      } catch {
        backupHeads.push({ key: candidate.objectKey, exists: false, bytes: null });
      }
    }
    const downloaded = await downloadBackupObject(BACKUP.objectKey);
    const downloadedSha = createHash("sha256").update(downloaded.body).digest("hex");
    const backupOk = downloadedSha === BACKUP.sha256 && downloaded.body.byteLength === BACKUP.bytes;
    await mkdir(join(process.cwd(), ".tmp", "phase64d2c1"), { recursive: true });
    await writeFile(join(process.cwd(), ".tmp", "phase64d2c1", "phase64d2b-international-history.dump"), downloaded.body);

    const editions = await primary.sql`
      select cs.name as edition,
        count(distinct m.id)::int as matches,
        count(distinct m.id) filter (where st.code = 'group')::int as group_matches,
        count(distinct m.id) filter (where st.code <> 'group')::int as knockout_matches,
        count(distinct p.team_id)::int as participants,
        count(distinct m.id) filter (where m.kickoff_precision = 'exact')::int as exact_kickoffs,
        count(distinct m.id) filter (where m.kickoff_precision = 'date')::int as date_kickoffs,
        count(distinct m.id) filter (where m.kickoff_precision is null or m.kickoff_precision not in ('exact','date'))::int as other_precision,
        count(distinct m.id) filter (where m.kickoff_precision = 'exact' and m.kickoff_at = date_trunc('day', m.kickoff_at at time zone 'UTC') at time zone 'UTC')::int as exact_midnight,
        count(distinct m.id) filter (where s.home_score_ft is not null)::int as regulation,
        count(distinct m.id) filter (where s.home_score_et is not null)::int as extra_time,
        count(distinct m.id) filter (where s.home_score_pen is not null)::int as shootouts,
        count(distinct m.id) filter (where ht.team_kind <> 'national' or at.team_kind <> 'national')::int as non_national_sides,
        count(distinct m.id) filter (where hp.team_id is null or ap.team_id is null)::int as missing_profiles
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      left join core.competition_stages st on st.id = m.stage_id
      left join core.competition_participants p on p.competition_season_id = cs.id
      join core.teams ht on ht.id = m.home_team_id
      join core.teams at on at.id = m.away_team_id
      left join core.national_team_profiles hp on hp.team_id = ht.id
      left join core.national_team_profiles ap on ap.team_id = at.id
      left join matches.match_scores s on s.match_id = m.id
      where c.slug in ('fifa-world-cup', 'uefa-european-championship')
      group by cs.name
      order by cs.name
    `;
    const duplicateFixtures = await primary.sql`
      select cs.name as edition, count(*)::int as duplicate_groups
      from (
        select m.competition_season_id, m.home_team_id, m.away_team_id, m.kickoff_at
        from matches.matches m
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.competitions c on c.id = cs.competition_id
        where c.slug in ('fifa-world-cup', 'uefa-european-championship')
        group by m.competition_season_id, m.home_team_id, m.away_team_id, m.kickoff_at
        having count(*) > 1
      ) d
      join core.competition_seasons cs on cs.id = d.competition_season_id
      group by cs.name
    `;
    const missingScores = await primary.sql`
      select m.id::text as id, cs.name as edition, st.code as stage, ht.name as home, at.name as away,
        s.home_score_ft, s.away_score_ft, s.home_score_et, s.away_score_et, s.home_score_pen, s.away_score_pen,
        m.kickoff_precision
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      left join core.competition_stages st on st.id = m.stage_id
      join core.teams ht on ht.id = m.home_team_id
      join core.teams at on at.id = m.away_team_id
      left join matches.match_scores s on s.match_id = m.id
      where c.slug in ('fifa-world-cup', 'uefa-european-championship')
        and (s.home_score_ft is null or s.away_score_ft is null)
      order by cs.name, ht.name, at.name
    `;
    const specialScores = await primary.sql`
      select m.id::text as id, cs.name as edition, c.slug as competition, st.code as stage, st.stage_type,
        s.home_score_ft, s.away_score_ft, s.home_score_et, s.away_score_et, s.home_score_pen, s.away_score_pen
      from matches.match_scores s
      join matches.matches m on m.id = s.match_id
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      left join core.competition_stages st on st.id = m.stage_id
      where s.home_score_et is not null or s.home_score_pen is not null
    `;
    const violations = specialScores.flatMap((row) => {
      const stage = String(row.stage_type ?? "") === "group" ? "group" as const : "knockout" as const;
      const scores = {
        homeFt: row.home_score_ft == null ? null : Number(row.home_score_ft),
        awayFt: row.away_score_ft == null ? null : Number(row.away_score_ft),
        homeEt: row.home_score_et == null ? null : Number(row.home_score_et),
        awayEt: row.away_score_et == null ? null : Number(row.away_score_et),
        homePen: row.home_score_pen == null ? null : Number(row.home_score_pen),
        awayPen: row.away_score_pen == null ? null : Number(row.away_score_pen),
      };
      const assessment = assessTournamentScores({ stage, scores });
      if (assessment.ok) return [];
      return [{ id: String(row.id), edition: String(row.edition), competition: String(row.competition), stage: row.stage, reason: assessment.reason, scores }];
    });
    const neutral = await primary.sql`
      select c.slug, m.is_neutral_venue, count(*)::int as matches
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      where c.slug in ('fifa-world-cup', 'uefa-european-championship', 'uefa-champions-league')
      group by c.slug, m.is_neutral_venue
      order by c.slug, m.is_neutral_venue
    `;
    const nationalTeams = await primary.sql`
      select t.id::text as id, t.name, p.fifa_code, p.association_name, c.iso2, c.name as country,
        cf.code as confederation, t.country_id is null as country_null
      from core.teams t
      join core.national_team_profiles p on p.team_id = t.id
      left join core.countries c on c.id = t.country_id
      left join core.confederations cf on cf.id = t.confederation_id
      where t.team_kind = 'national'
      order by p.fifa_code
    `;
    const duplicateFifa = await primary.sql`
      select fifa_code, count(*)::int as rows
      from core.national_team_profiles
      group by fifa_code
      having count(*) > 1
    `;
    const nationalMappings = await primary.sql`
      select count(*)::int as mappings
      from ingestion.external_entity_ids e
      join core.teams t on t.entity_id = e.canonical_entity_id
      where t.team_kind = 'national'
    `;
    const nationalProvenance = await primary.sql`
      select count(*)::int as provenance
      from ingestion.source_provenance sp
      join core.teams t on t.entity_id = sp.canonical_entity_id
      where t.team_kind = 'national'
    `;
    const duplicateProvenance = await primary.sql`
      select count(*)::int as groups, coalesce(sum(extra_rows), 0)::int as extra_rows
      from (
        select count(*) - 1 as extra_rows
        from ingestion.source_provenance
        group by canonical_entity_id, record_kind, record_id, provider_code, content_hash
        having count(*) > 1
      ) d
    `;
    const anchors = await primary.sql`
      select
        (select co.iso2 from core.competitions c
          join core.entity_registry e on e.id = c.entity_id
          join core.countries co on co.id = c.country_id
          where e.canonical_key = 'competition:de:league:male:bundesliga') as german_iso2,
        (select co.iso2 from core.competitions c
          join core.entity_registry e on e.id = c.entity_id
          join core.countries co on co.id = c.country_id
          where e.canonical_key = 'competition:at:league:male:austrian-bundesliga') as austrian_iso2,
        (select status from ingestion.data_conflicts where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi_status,
        (select status from ingestion.data_conflicts where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium_status,
        (select count(*)::int from core.teams where id = 'b18eae3a-acf1-45db-8854-41ebe3e91f66'::uuid) as al_hilal,
        (select count(*)::int from core.teams where id = '39818f41-24b0-48b3-ae14-68830f93ef6a'::uuid) as al_ahli,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league') as champions_league
    `;
    const sourceKickoffs = [];
    for (const edition of EDITIONS) {
      const parts = [];
      for (const file of edition.files) {
        const text = await readFile(join(process.cwd(), file.relativePath), "utf8");
        parts.push(parseOpenFootballText({ text, calendarYear: edition.calendarYear, defaultStage: file.defaultStage }));
      }
      const fixtures = parts.flatMap((part) => part.fixtures);
      sourceKickoffs.push({
        edition: edition.key,
        fixtures: fixtures.length,
        exact: fixtures.filter((fixture) => fixture.kickoffPrecision === "exact").length,
        date: fixtures.filter((fixture) => fixture.kickoffPrecision === "date").length,
        unknown: fixtures.filter((fixture) => fixture.kickoffPrecision === "unknown").length,
        timezoneNote: edition.key === "worldcup-2022"
          ? "Retained files contain clock times and no UTC offset, so the parser stores date precision."
          : "An explicit UTC offset or the file header offset makes a clock exact. A second match on a date line without its own clock stays date precision.",
      });
    }
    const productionKickoffTotal = editions.reduce((sum, row) => ({
      exact: sum.exact + Number(row.exact_kickoffs),
      date: sum.date + Number(row.date_kickoffs),
      other: sum.other + Number(row.other_precision),
      midnight: sum.midnight + Number(row.exact_midnight),
    }), { exact: 0, date: 0, other: 0, midnight: 0 });

    const linkedCountries = nationalTeams.filter((row) => row.country_null !== true).length;
    const nullCountries = nationalTeams.filter((row) => row.country_null === true).length;
    const withConfederation = nationalTeams.filter((row) => row.confederation != null).length;
    const homeNations = ["ENG", "SCO", "WAL", "NIR"].map((code) => {
      const row = nationalTeams.find((team) => team.fifa_code === code);
      return { code, present: Boolean(row), countryNull: row ? row.country_null === true : null };
    });

    const candidateSizes = CLEANUP_CANDIDATES.map((candidate) => {
      const row = described.find((item) => item.endpoint === "restore" && item.name === candidate.name);
      const head = backupHeads.find((item) => item.key === candidate.objectKey);
      return {
        name: candidate.name,
        endpoint: "ep-tiny-waterfall-bin0r4v4",
        branch: "phase53-restore-verify",
        sqlBytes: row?.bytes ?? null,
        backupObject: candidate.objectKey,
        recordedChecksum: candidate.sha256,
        backupExists: head?.exists ?? false,
        backupBytes: head?.bytes ?? null,
        latestRecoveryReference: false,
        applicationDependency: "No runtime connection uses this database. The app reads primary and TEST.",
        activeConnections: Number(activity.find((item) => String(item.name) === candidate.name)?.connections ?? 0),
        eligibleForProposal: Boolean(row && head?.exists),
      };
    });
    const reclaimableBytes = candidateSizes.reduce((sum, row) => sum + (row.eligibleForProposal ? row.sqlBytes ?? 0 : 0), 0);
    const afterCleanup = projectCapacity({
      inventoryBytes: inventory.totalBytes - reclaimableBytes + (projection.accepted ? primarySqlBytes : 0),
      authorizedGrowthBytes: MAX_TEST_SQL_BYTES,
      projectedRestoreBytes: projection.accepted ? 0 : primarySqlBytes,
    });
    const minimumReclamation = projection.accepted ? 0 : Math.max(0, -projection.stressedReserveBytes + 1);

    const storageOk = projection.accepted && restoreWithinCeiling && inventory.duplicateCount === 0;
    const computeEstimateOk = estimatedRemainingHours >= 10;
    const baselineOk = footballDiffs.length === 0 && Math.abs(sqlDrift) <= PAGE_DRIFT_BYTES;
    const targetsOk = String(testDirect[0]?.db) === "neondb" && String(pooledDb[0]?.db) === "neondb";
    const createRestoreDatabase = storageOk && computeEstimateOk && baselineOk && targetsOk && backupOk;

    const capacityEvidence = {
      phase: PHASE,
      at: new Date().toISOString(),
      approvals,
      productionFootballWrites: 0,
      providerRequests: 0,
      formula: "projectedBytes = inventory + authorizedGrowth + projectedRestore; stressedBytes = ceil(projectedBytes * 1.5); reserves subtract from 1000000000",
      phase64d2bDiscrepancy: {
        evidencePlanningBytes: priorPlanning,
        evidenceStressBytes: priorGrowthOnlyStress,
        evidenceStressedReserveBytes: DECIMAL_GB_BYTES - priorGrowthOnlyStress,
        implementation: "knownSql + round(1.5 * (primaryCeiling + testCeiling)). The inventory itself was not multiplied.",
        correctedProjectionBytes: correctedPrior.projectedBytes,
        correctedStressedBytes: correctedPrior.stressedBytes,
        correctedStressedReserveBytes: correctedPrior.stressedReserveBytes,
        note: "The completion report repeated the implementation reserve of 430967296. Applying 1.5 to the same 563789824 projection produces 845684736 and reserve 154315264. This phase uses the corrected formula.",
      },
      ownerConsole: {
        plan: "Free",
        monthlyUsd: 0,
        storageLimit: "1 decimal GB",
        decimalGbBytes: DECIMAL_GB_BYTES,
        computeAllowanceHours: 100,
        branchLimit: 10,
        autoscaling: "0.25-2 CU",
        freshReading: false,
        currentDisplayedComputeUsage: null,
        currentDisplayedStorage: null,
        displayedStorageScope: "not available in this phase",
        historicalDisplayedComputeHours: historicalComputeHours,
        historicalReadingIsNotCurrent: true,
        estimatedAdditionalHoursSinceHistoricalReading: estimatedAdditionalHours,
        estimatedRemainingHours,
        estimateIsNotAConsoleReading: true,
        branchCountPreviouslyConfirmed: 3,
        branchCountReadThisPhase: false,
        branchesCreated: 0,
      },
      projection: {
        ...projection,
        projectedRestoreBytes: primarySqlBytes,
        authorizedTestGrowthBytes: MAX_TEST_SQL_BYTES,
        projectedDecimalMb: decimalMegabytes(projection.projectedBytes),
        projectedBinaryMib: binaryMebibytes(projection.projectedBytes),
        stressedDecimalMb: decimalMegabytes(projection.stressedBytes),
        stressedBinaryMib: binaryMebibytes(projection.stressedBytes),
        unstressedReserveDecimalMb: decimalMegabytes(projection.unstressedReserveBytes),
        stressedReserveDecimalMb: decimalMegabytes(projection.stressedReserveBytes),
      },
      sqlIsNotBillableStorage: true,
      createRestoreDatabase,
      gates: {
        targets: targetsOk,
        baseline: baselineOk,
        backupChecksum: backupOk,
        storage: storageOk,
        computeEstimate: computeEstimateOk,
      },
    };
    const inventoryEvidence = {
      phase: PHASE,
      duplicateRowsIgnored: inventory.duplicateCount,
      totalSqlBytes: inventory.totalBytes,
      totalDecimalMb: decimalMegabytes(inventory.totalBytes),
      totalBinaryMib: binaryMebibytes(inventory.totalBytes),
      databases: described,
      restoreActivity: activity.map((row) => ({ name: String(row.name), connections: Number(row.connections) })),
      targetDatabaseAlreadyExists: targetExists,
    };
    const cleanup = {
      phase: PHASE,
      execute: false,
      deletionAuthorized: false,
      endpoint: "ep-tiny-waterfall-bin0r4v4",
      branch: "phase53-restore-verify",
      candidates: candidateSizes,
      reclaimableSqlBytes: reclaimableBytes,
      minimumReclamationForRestoreGateBytes: minimumReclamation,
      projectedAfterCleanup: afterCleanup,
      protected: [
        "primary neondb",
        "TEST neondb",
        "restore-branch neondb",
        "postgres",
        "template0",
        "template1",
        "football_hub_phase64d1f_finalized_restore",
        "football_hub_phase64b_secondary_restore",
        "unassociated and unknown databases",
        "any database whose backup head failed",
      ],
      recovery: "Keep every private R2 object. A future cleanup approval must name the exact databases. Restore from the matching dump before dropping a copy. Do not drop the latest verified restore.",
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d2c1-capacity-evidence.json"), JSON.stringify(capacityEvidence, null, 2));
    await writeFile(join(OPS, "phase64d2c1-database-inventory.json"), JSON.stringify(inventoryEvidence, null, 2));
    await writeFile(join(OPS, "phase64d2c1-cleanup-proposal.json"), JSON.stringify(cleanup, null, 2));
    await writeFile(join(OPS, "phase64d2c1-kickoff-audit.json"), JSON.stringify({
      phase: PHASE,
      productionChanged: false,
      reportClaim: { exact: 281, dateOnly: 64 },
      perEditionSentencesImplied: { exact: 269, dateOnly: 76 },
      production: productionKickoffTotal,
      byEdition: editions.map((row) => ({
        edition: row.edition,
        exact: Number(row.exact_kickoffs),
        date: Number(row.date_kickoffs),
        other: Number(row.other_precision),
        exactMidnight: Number(row.exact_midnight),
      })),
      retainedSource: sourceKickoffs,
      rootCause: "The completion total subtracted only the 64 World Cup 2022 date-only fixtures from 345 and reported 281 exact. The same report's Euro 2016 and Euro 2024 sentences add 12 further date-only fixtures. 345 - 76 = 269. The production query is the count to keep.",
      premierLeagueLabelsRepaired: false,
    }, null, 2));
    await writeFile(join(OPS, "phase64d2c1-score-integrity-audit.json"), JSON.stringify({
      phase: PHASE,
      productionChanged: false,
      internationalMissingRegulation: missingScores,
      extraTimeAndShootoutRows: specialScores.length,
      violations,
      footballDataEuro2024: {
        rawPayloadStored: false,
        summaryChecksumIsNotPayloadEvidence: true,
        reconciliation: "No score correction in this phase. A future reconciliation needs the permitted raw payload, not the summary checksum.",
      },
    }, null, 2));
    await writeFile(join(OPS, "phase64d2c1-neutral-venue-audit.json"), JSON.stringify({
      phase: PHASE,
      productionChanged: false,
      schema: "matches.is_neutral_venue is boolean NOT NULL. It cannot store unknown.",
      storedCounts: neutral,
      contract: venueNeutrality({ sourceDeclared: null }),
      storedFalseIsNotVerifiedNonNeutral: true,
      tournamentTypeDoesNotImplyNeutral: true,
      futureMigration: "Add a text or nullable value with verified_neutral, verified_non_neutral, and unknown. Do not apply that migration in this phase.",
    }, null, 2));
    await writeFile(join(OPS, "phase64d2c1-national-team-audit.json"), JSON.stringify({
      phase: PHASE,
      productionChanged: false,
      teams: nationalTeams.length,
      profiles: nationalTeams.length,
      linkedCountries,
      nullCountryRelationships: nullCountries,
      confederationLinks: withConfederation,
      duplicateFifaCodes: duplicateFifa,
      mappings: Number(nationalMappings[0]?.mappings ?? 0),
      provenanceRows: Number(nationalProvenance[0]?.provenance ?? 0),
      duplicateProvenanceGroups: Number(duplicateProvenance[0]?.groups ?? 0),
      duplicateProvenanceExtraRows: Number(duplicateProvenance[0]?.extra_rows ?? 0),
      homeNations,
      unitedKingdomTeam: nationalTeams.some((row) => String(row.fifa_code) === "GBR" || String(row.name) === "United Kingdom"),
      countriesCreated: 0,
      rows: nationalTeams,
    }, null, 2));
    await writeFile(join(OPS, "phase64d2c1-maintenance-evidence.json"), JSON.stringify({
      phase: PHASE,
      at: new Date().toISOString(),
      approvals,
      targets: { primaryHost, testHost, restoreHost, testDirect: String(testDirect[0]?.db), testPooled: String(pooledDb[0]?.db) },
      baseline: { footballDiffs, primarySqlBytes, sqlDrift, pageDriftAllowanceBytes: PAGE_DRIFT_BYTES },
      uuidDigests: digests[0],
      anchors: anchors[0],
      internationalEditions: editions,
      duplicateFixtureGroups: duplicateFixtures,
      backup: {
        objectKey: BACKUP.objectKey,
        sha256: downloadedSha,
        bytes: downloaded.body.byteLength,
        expectedSha256: BACKUP.sha256,
        matches: backupOk,
        privateBucket: true,
        republished: false,
      },
      createRestoreDatabase,
      providerRequests: 0,
    }, null, 2));
    console.log(JSON.stringify({
      ok: createRestoreDatabase,
      footballDiffs,
      sqlDrift,
      inventoryBytes: inventory.totalBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      unstressedReserveBytes: projection.unstressedReserveBytes,
      backupOk,
      createRestoreDatabase,
      internationalMatches: editions.reduce((sum, row) => sum + Number(row.matches), 0),
      kickoff: productionKickoffTotal,
      missingRegulation: missingScores.length,
      scoreViolations: violations.length,
      nationalTeams: nationalTeams.length,
      linkedCountries,
    }));
    if (!targetsOk || !backupOk) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
    await restore.end({ timeout: 5 });
    await pooled.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
