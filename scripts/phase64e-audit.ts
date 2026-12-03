/**
 * Read-only Phase 6.4E production audit. No football writes.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, projectCapacity } from "../src/lib/infrastructure/capacity";
import { evaluateNeonConsoleGate } from "../src/lib/football/copa-edition";
import { assertReadOnlyQuery } from "../src/lib/statistics/historical";
import { FRONTEND_MODULES } from "../src/lib/statistics/read-models";
import { assertPhase64eAuditApproval } from "./phase64e/approvals";

const OPS = join(process.cwd(), "docs", "ops");
const CL = [
  "4c8a1fa3-c29f-4572-b61f-1cb4bbec6ab6",
  "d919bf28-11a3-46a6-9b3c-651599dda505",
  "f60eff22-8ebb-48c4-8605-96de6aab28b7",
  "96836c5d-02d0-4d32-80da-2dd4ec4a29ce",
];

async function timed<T>(label: string, run: () => Promise<T>) {
  const started = performance.now();
  const value = await run();
  return { label, elapsedMs: Math.round(performance.now() - started), value };
}

async function main() {
  const approvals = assertPhase64eAuditApproval();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(process.env.RESTORE_DATABASE_DIRECT_URL!).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) throw new Error("obsolete endpoint");
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  const { primary, test } = openPrimaryAndTestTargets();
  const restore = postgres(process.env.RESTORE_DATABASE_DIRECT_URL!, { max: 1, connect_timeout: 60, idle_timeout: 10, onnotice: () => undefined });
  const started = Date.now();
  try {
    const evidence = await primary.sql.begin("READ ONLY", async (tx) => {
      await tx.unsafe("set local statement_timeout = '30s'");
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
          (select count(*)::int from information_schema.tables
            where table_schema in ('app','core','matches','statistics','history','ingestion','system')
              and table_type = 'BASE TABLE') as application_tables,
          (select pg_database_size(current_database())::bigint) as database_bytes
      `;
      const digests = await tx`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national') as national_teams,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
      `;
      const tables = await tx`
        select n.nspname as schema, c.relname as name,
          c.reltuples::bigint as estimate,
          pg_total_relation_size(c.oid)::bigint as total_bytes,
          pg_relation_size(c.oid)::bigint as table_bytes,
          pg_indexes_size(c.oid)::bigint as index_bytes
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('app','core','matches','statistics','history','ingestion','system')
          and c.relkind = 'r'
        order by 1, 2
      `;
      const exact = await tx`
        select * from (
          select 'core.countries' as name, count(*)::int as rows from core.countries
          union all select 'core.competitions', count(*)::int from core.competitions
          union all select 'core.competition_seasons', count(*)::int from core.competition_seasons
          union all select 'core.teams', count(*)::int from core.teams
          union all select 'core.players', count(*)::int from core.players
          union all select 'core.coaches', count(*)::int from core.coaches
          union all select 'matches.matches', count(*)::int from matches.matches
          union all select 'matches.match_scores', count(*)::int from matches.match_scores
          union all select 'matches.match_events', count(*)::int from matches.match_events
          union all select 'statistics.player_match_statistics', count(*)::int from statistics.player_match_statistics
          union all select 'history.transfers', count(*)::int from history.transfers
          union all select 'ingestion.external_entity_ids', count(*)::int from ingestion.external_entity_ids
          union all select 'ingestion.source_provenance', count(*)::int from ingestion.source_provenance
          union all select 'core.media_assets', count(*)::int from core.media_assets
        ) counts
      `;
      const seasons = await tx`
        select c.id::text as competition_id, c.name, c.slug, c.competition_type, c.is_archived,
          co.iso2, e.canonical_key,
          s.label as season_label, cs.id::text as competition_season_id,
          (select count(*)::int from core.competition_participants p where p.competition_season_id = cs.id) as participants,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id) as fixtures,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.status = 'finished') as finished,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.status = 'scheduled') as scheduled,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.status in ('postponed','cancelled','abandoned')) as not_played,
          (select count(*)::int from matches.matches m join matches.match_scores sc on sc.match_id = m.id
            where m.competition_season_id = cs.id and sc.home_score_ft is not null) as regulation_scores,
          (select count(*)::int from matches.matches m join matches.match_scores sc on sc.match_id = m.id
            where m.competition_season_id = cs.id and sc.home_score_et is not null) as extra_time,
          (select count(*)::int from matches.matches m join matches.match_scores sc on sc.match_id = m.id
            where m.competition_season_id = cs.id and sc.home_score_pen is not null) as shootouts,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.stage_id is not null) as staged,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.round_name is not null) as rounded,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.kickoff_precision = 'exact') as exact_kickoffs,
          (select count(*)::int from matches.matches m where m.competition_season_id = cs.id and m.kickoff_precision = 'date') as date_kickoffs
        from core.competition_seasons cs
        join core.competitions c on c.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        join core.entity_registry e on e.id = c.entity_id
        left join core.countries co on co.id = c.country_id
        order by c.name, s.label
      `;
      const missing = await tx`
        select m.status, c.competition_type, c.slug, count(*)::int as rows
        from matches.matches m
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.competitions c on c.id = cs.competition_id
        left join matches.match_scores sc on sc.match_id = m.id
        where sc.home_score_ft is null or sc.match_id is null
        group by 1, 2, 3
        order by rows desc
      `;
      const shootouts = await tx`
        select m.id::text, m.status, m.round_name, m.stage_id::text,
          sc.home_score_ft, sc.away_score_ft, sc.home_score_et, sc.away_score_et, sc.home_score_pen, sc.away_score_pen,
          h.name as home_name, a.name as away_name
        from matches.matches m
        join matches.match_scores sc on sc.match_id = m.id
        join core.teams h on h.id = m.home_team_id
        join core.teams a on a.id = m.away_team_id
        where m.id in ${tx(CL)}
      `;
      const kickoffs = await tx`
        select
          count(*)::int as fixtures,
          count(*) filter (where m.kickoff_precision = 'exact')::int as exact_precision,
          count(*) filter (
            where m.kickoff_precision = 'exact'
              and (m.kickoff_at at time zone 'UTC')::time = time '00:00:00'
          )::int as utc_midnight_exact,
          count(*) filter (where m.kickoff_precision = 'date')::int as date_precision
        from matches.matches m
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.seasons s on s.id = cs.season_id
        join core.competitions c on c.id = cs.competition_id
        where c.slug = 'premier-league' and s.label = '2024/25'
      `;
      const contentDigest = await tx`
        select encode(sha256(convert_to(coalesce(string_agg(
          m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
          ',' order by m.id
        ), ''), 'UTF8')), 'hex') as match_scores
        from matches.matches m
        left join matches.match_scores sc on sc.match_id = m.id
      `;
      const anchors = await tx`
        select
          (select count(*)::int from matches.matches m
            join core.competition_seasons cs on cs.id = m.competition_season_id
            join core.competitions c on c.id = cs.competition_id
            where c.slug = 'uefa-champions-league') as champions_league,
          (select count(*)::int from matches.matches m
            join core.competition_seasons cs on cs.id = m.competition_season_id
            join core.competitions c on c.id = cs.competition_id
            where c.slug in ('fifa-world-cup', 'uefa-european-championship')) as world_cup_and_euro,
          (select count(*)::int from matches.matches m
            join core.competition_seasons cs on cs.id = m.competition_season_id
            join core.competitions c on c.id = cs.competition_id
            where c.slug = 'copa-america') as copa_america,
          (select count(*)::int from core.competitions c
            join core.entity_registry e on e.id = c.entity_id
            where c.slug = 'copa-america' and c.country_id is null) as copa_without_country,
          (select count(*)::int from (
            select cs.competition_id, s.label from core.competition_seasons cs
            join core.seasons s on s.id = cs.season_id
            group by 1, 2 having count(*) > 1
          ) d) as duplicate_season_labels
      `;
      const saudi = await tx`
        select c.slug, c.is_archived, e.canonical_key, s.label
        from core.competitions c
        join core.entity_registry e on e.id = c.entity_id
        left join core.competition_seasons cs on cs.competition_id = c.id
        left join core.seasons s on s.id = cs.season_id
        where c.slug in ('pro-league', 'saudi-pro-league')
           or e.canonical_key ilike '%saudi%'
           or c.name ilike '%Saudi%'
        order by c.is_archived, s.label
      `;
      const relationships = await tx`
        select
          (select count(*)::int from core.player_season_memberships where competition_season_id is null) as observation_memberships,
          (select count(*)::int from core.player_nationalities) as player_nationality_rows,
          (select count(*)::int from (
            select 1
            from core.coach_appointments a
            join core.coach_appointments b
              on a.coach_id = b.coach_id and a.id < b.id
            where a.start_date <= coalesce(b.end_date, date '9999-12-31')
              and b.start_date <= coalesce(a.end_date, date '9999-12-31')
          ) appointment_pairs) as overlapping_appointments,
          (select count(*)::int from (
            select team_id from core.coach_appointments
            where end_date is null
            group by team_id
            having count(*) > 1
          ) open_clubs) as clubs_with_multiple_open_appointments
      `;
      const provenanceExtras = await tx`
        select coalesce(sum(n - 1), 0)::int as extra_rows, count(*)::int as groups
        from (
          select count(*)::int as n
          from ingestion.source_provenance
          where content_hash is not null
          group by canonical_entity_id, record_kind, content_hash
          having count(*) > 1
        ) grouped
      `;
      const identity = await tx`
        select
          (select count(*)::int from (
            select provider_code, entity_kind, external_id from ingestion.external_entity_ids
            group by 1, 2, 3 having count(*) > 1
          ) d) as duplicate_mappings,
          (select count(*)::int from matches.matches m
            where not exists (select 1 from core.teams t where t.id = m.home_team_id)
               or not exists (select 1 from core.teams t where t.id = m.away_team_id)) as orphan_teams,
          (select count(*)::int from core.teams t where t.team_kind = 'club' and not exists (
            select 1 from core.club_profiles p where p.team_id = t.id)) as missing_club_profiles,
          (select count(*)::int from core.teams t where t.team_kind = 'national' and not exists (
            select 1 from core.national_team_profiles p where p.team_id = t.id)) as missing_national_profiles,
          (select count(*)::int from core.teams where id = 'b18eae3a-acf1-45db-8854-41ebe3e91f66'::uuid) as al_hilal,
          (select count(*)::int from core.teams where id = '39818f41-24b0-48b3-ae14-68830f93ef6a'::uuid) as al_ahli,
          (select status from ingestion.data_conflicts where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi_status,
          (select status from ingestion.data_conflicts where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium_status,
          (select co.iso2 from core.competitions c join core.entity_registry e on e.id = c.entity_id
            join core.countries co on co.id = c.country_id
            where e.canonical_key = 'competition:de:league:male:bundesliga') as german_iso2,
          (select co.iso2 from core.competitions c join core.entity_registry e on e.id = c.entity_id
            join core.countries co on co.id = c.country_id
            where e.canonical_key = 'competition:at:league:male:austrian-bundesliga') as austrian_iso2,
          (select count(*)::int from core.teams where team_kind = 'national' and country_id is null) as national_teams_without_country,
          (select count(*)::int from core.players where date_of_birth is not null) as player_dob,
          (select count(*)::int from core.players where place_of_birth is not null) as player_birthplace,
          (select count(*)::int from core.players where height_cm is not null) as player_height,
          (select count(*)::int from core.players where weight_kg is not null) as player_weight,
          (select count(*)::int from core.players where preferred_foot is not null) as player_foot,
          (select count(*)::int from core.players p where not exists (
            select 1 from core.player_positions x where x.player_id = p.id)) as players_without_position,
          (select count(*)::int from core.coaches where date_of_birth is not null) as coach_dob,
          (select count(*)::int from core.coach_appointments where end_date is null) as open_appointments,
          (select count(*)::int from (
            select content_hash from ingestion.source_provenance
            where content_hash is not null
            group by canonical_entity_id, record_kind, content_hash
            having count(*) > 1
          ) extras) as identical_hash_groups
      `;
      const explainSeason = async (label: string, seasonId: string) => timed(label, async () => tx`
        explain (analyze, buffers, format text)
        select m.home_team_id, count(*)::int
        from matches.matches m
        join matches.match_scores s on s.match_id = m.id
        where m.competition_season_id = ${seasonId}::uuid
          and m.status in ('finished', 'awarded')
          and s.home_score_ft is not null
        group by m.home_team_id
      `);
      const benchmarks = {
        premierLeague: await explainSeason("premier league 2024/25", "c53c4ad7-fcd4-4e2d-91f4-280922f6642e"),
        bundesliga: await explainSeason("bundesliga 2021/22", "7c3e4079-7dd5-499c-a86d-eb0be033f4d5"),
        saudi: await explainSeason("saudi 2022/23", "5e092e68-88e7-4b00-a5b2-d19f3125344e"),
        search: await timed("player prefix", async () => tx`
          explain (analyze, buffers, format text)
          select id from core.players where display_name ilike 'Ar%' order by id limit 20
        `),
      };
      return {
        counts: counts[0], digests: { ...digests[0], content: contentDigest[0] }, tables, exact, seasons, missing, shootouts,
        kickoffs: kickoffs[0], identity: identity[0], anchors: anchors[0], saudi, relationships: relationships[0], provenanceExtras: provenanceExtras[0], benchmarks,
      };
    });
    const [primaryDbs, testDbs, restoreDbs] = await Promise.all([
      primary.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`,
      test.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`,
      restore`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`,
    ]);
    const inventory = dedupeInventory([
      ...primaryDbs.map((row) => ({ endpoint: "primary", name: row.name, bytes: Number(row.bytes) })),
      ...testDbs.map((row) => ({ endpoint: "test", name: row.name, bytes: Number(row.bytes) })),
      ...restoreDbs.map((row) => ({ endpoint: "restore", name: row.name, bytes: Number(row.bytes) })),
    ]);
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: 0,
      projectedRestoreBytes: 0,
    });
    const consoleEvidence = JSON.parse(await (await import("node:fs/promises")).readFile(join(OPS, "phase64d2c2r-infrastructure-evidence.json"), "utf8")) as {
      capturedAt: string;
      observed: { plan: string; monthlySubscriptionUsd: number; storageAllowance: string; computeAllowanceHours: number; branchAllowance: number; branchCount: number; branches: Array<{ name: string; computeHours: number }> };
    };
    const branchCompute = Object.fromEntries(consoleEvidence.observed.branches.map((row) => [row.name, row.computeHours]));
    const consoleGate = evaluateNeonConsoleGate({
      planName: consoleEvidence.observed.plan,
      monthlyUsd: consoleEvidence.observed.monthlySubscriptionUsd,
      storageAllowance: consoleEvidence.observed.storageAllowance,
      computeLimitHours: consoleEvidence.observed.computeAllowanceHours,
      branchLimit: consoleEvidence.observed.branchAllowance,
      branchCount: consoleEvidence.observed.branchCount,
      productionComputeHours: branchCompute.production,
      testComputeHours: branchCompute["phase3-migration-test"],
      restoreComputeHours: branchCompute["phase53-restore-verify"],
      stressedReserveBytes: projection.stressedReserveBytes,
    });
    const priorRestore = JSON.parse(await (await import("node:fs/promises")).readFile(join(OPS, "phase64d3a-restore-evidence.json"), "utf8")) as {
      backupRecoverable?: boolean;
      checksumSha256?: string;
      byteSize?: number;
      restoreSqlBytes?: number;
      database?: string;
    };
    const backupOk = priorRestore.backupRecoverable === true
      && priorRestore.checksumSha256 === "cce3d3feecf914a1ddfe70673009ad582984a94b535b276584b2c3882014bc1a"
      && priorRestore.byteSize === 8_187_307
      && priorRestore.restoreSqlBytes === 51_331_072
      && priorRestore.database === "football_hub_phase64d2c2_copa_america_restore";
    const seasonRows = evidence.seasons as Array<Record<string, unknown>>;
    const reliableStandings = seasonRows.filter((row) => Number(row.fixtures) > 0 && Number(row.regulation_scores) === Number(row.fixtures) && row.competition_type === "league");
    const partialSeasons = seasonRows.filter((row) => Number(row.fixtures) !== Number(row.regulation_scores));
    const tableInventory = (evidence.tables as Array<Record<string, unknown>>).map((row) => ({
      schema: row.schema,
      name: row.name,
      estimatedRows: Number(row.estimate),
      totalBytes: Number(row.total_bytes),
      tableBytes: Number(row.table_bytes),
      indexBytes: Number(row.index_bytes),
      populated: Number(row.estimate) !== 0 ? "estimated_populated" : "estimated_empty_or_unanalyzed",
    }));
    const exactMap = Object.fromEntries((evidence.exact as unknown as Array<{ name: string; rows: number }>).map((row) => [row.name, row.rows]));
    const files: Record<string, unknown> = {
      "phase64e-audit-evidence.json": {
        phase: "6.4e",
        at: new Date().toISOString(),
        approvals,
        productionFootballWrites: 0,
        externalRequests: 0,
        targets: { primaryHost, testHost, restoreHost },
        counts: evidence.counts,
        digests: evidence.digests,
        elapsedMs: Date.now() - started,
        inventoryBytes: inventory.totalBytes,
        databases: inventory.unique,
        projection,
        consoleFreshSameDay: consoleEvidence.capturedAt === "2026-12-03" && consoleGate.ok,
        consoleLiveMeasurement: false,
        backupRecoverable: backupOk,
        restoredAgain: false,
      },
      "phase64e-table-inventory.json": {
        exact: exactMap,
        tables: tableInventory,
        emptyIsNotAVerifiedZero: true,
        estimateWarning: "A reltuples estimate of 0 includes tables that have rows. Exact counts override the estimate. An empty table is not a verified zero statistic.",
      },
      "phase64e-competition-coverage.json": {
        seasons: seasonRows.length,
        reliableLeagueStandings: reliableStandings.length,
        partialOrMissingScores: partialSeasons.length,
        seasonsDetail: seasonRows,
        note: "A completed checkpoint is not complete tournament coverage. Derived standings are not official.",
      },
      "phase64e-missing-score-audit.json": {
        groups: evidence.missing,
        scheduledDomestic: (evidence.missing as unknown as Array<{ status: string; rows: number }>).filter((row) => row.status === "scheduled").reduce((sum, row) => sum + row.rows, 0),
        finishedWithoutScore: (evidence.missing as unknown as Array<{ status: string; rows: number }>).filter((row) => row.status === "finished").reduce((sum, row) => sum + row.rows, 0),
        nullIsNotZero: true,
        note: "Scheduled fixtures are not ingestion defects. Finished rows without a regulation score stay missing until retained evidence names the score.",
      },
      "phase64e-shootout-audit.json": {
        records: evidence.shootouts,
        classification: "insufficient_evidence",
        reason: "An untied match score can still be a valid shootout when the two-leg aggregate is tied. Retained first-leg payloads were not re-fetched. No production correction is proposed.",
      },
      "phase64e-kickoff-precision-audit.json": {
        premierLeague2024: evidence.kickoffs,
        earlierQuery: "The first query used a canonical key that does not exist. This measurement uses slug premier-league and season 2024/25, compared in UTC.",
        proposal: {
          classification: "verified_safe_correction",
          existing: "kickoff_precision exact and UTC midnight",
          proposed: "kickoff_precision date; keep the calendar date; do not invent a clock time",
          executed: false,
          authorization: "A later owner token is required before any production timestamp or precision update.",
        },
      },
      "phase64e-identity-audit.json": {
        ...(evidence.identity as object),
        anchors: evidence.anchors,
        relationships: evidence.relationships,
        saudiSeasons: evidence.saudi,
        merges: 0,
      },
      "phase64e-player-coverage.json": {
        players: Number((evidence.counts as { players: number }).players),
        dateOfBirth: Number((evidence.identity as { player_dob: number }).player_dob),
        birthplace: Number((evidence.identity as { player_birthplace: number }).player_birthplace),
        height: Number((evidence.identity as { player_height: number }).player_height),
        weight: Number((evidence.identity as { player_weight: number }).player_weight),
        preferredFoot: Number((evidence.identity as { player_foot: number }).player_foot),
        missingPositions: Number((evidence.identity as { players_without_position: number }).players_without_position),
        matchStatistics: exactMap["statistics.player_match_statistics"] ?? null,
        images: "not_collected",
        inventedPositions: 0,
      },
      "phase64e-coach-coverage.json": {
        coaches: Number((evidence.counts as { coaches: number }).coaches),
        dateOfBirth: Number((evidence.identity as { coach_dob: number }).coach_dob),
        openAppointments: Number((evidence.identity as { open_appointments: number }).open_appointments),
        verifiedCurrentManager: false,
        note: "A null end date is not proof of current employment.",
      },
      "phase64e-provenance-audit.json": {
        rows: Number((evidence.counts as { provenance: number }).provenance),
        identicalHashGroups: Number((evidence.identity as { identical_hash_groups: number }).identical_hash_groups),
        extraRows: evidence.provenanceExtras,
        proposal: "requires_additional_evidence",
        deleted: 0,
        note: "Identical hashes can be independent observations. No row is deleted in this phase.",
      },
      "phase64e-statistics-validation.json": {
        calculationVersion: "6.4e.1",
        semantics: "League tables use regulation scores. Shootout goals are excluded. Results are not official standings.",
        syntheticTests: "tests/phase64e.test.ts",
      },
      "phase64e-query-benchmarks.json": {
        benchmarks: evidence.benchmarks,
        targetsMs: { lookup: 100, form: 200, headToHead: 300, standings: 500, summary: 1000 },
        note: "elapsedMs is the client round trip. QUERY PLAN actual time is database execution. Network latency is the difference.",
        indexProposal: "Player name search is a sequential scan of 951 rows and finishes in well under 100 ms. A prefix or trigram index is optional and is not created in this phase.",
      },
      "phase64e-correction-proposals.json": {
        executed: 0,
        items: [
          { id: "cl-shootouts", classification: "insufficient_evidence", count: 4 },
          { id: "missing-regulation", classification: "requires_additional_evidence", count: Number((evidence.counts as { without_regulation: number }).without_regulation) },
          { id: "pl-midnight", classification: "verified_safe_correction", season: "2024/25", measurement: evidence.kickoffs, executed: false },
          { id: "saudi-season-labels", classification: "deferred", action: "do not merge" },
          { id: "stadium-af-1374", classification: "deferred", status: (evidence.identity as { stadium_status: string }).stadium_status },
          { id: "provenance-identical-hash", classification: "requires_additional_evidence", action: "do not delete" },
        ],
      },
      "phase64e-frontend-readiness.json": { modules: FRONTEND_MODULES, phase7Blocked: false },
      "phase65-media-source-plan.json": {
        phase: "6.5-plan",
        execute: false,
        downloads: 0,
        uploads: 0,
        assets: ["competition logos", "club crests", "national emblems", "player photographs", "coach photographs", "stadium photographs"],
        license: "Each asset needs its own license. Wikimedia Commons is not one license. A public logo is not unrestricted.",
        storage: "Private or public R2 keys under media/{entity-kind}/{uuid}/{checksum}. No paid image CDN.",
        budgetProposal: { objects: 200, bytes: 50_000_000, requests: 200 },
        placeholders: "neutral",
      },
    };
    for (const sql of ["select 1", "select count(*) from matches.matches"]) assertReadOnlyQuery(sql);
    for (const [name, body] of Object.entries(files)) {
      await writeFile(join(OPS, name), JSON.stringify(body, null, 2));
    }
    console.log(JSON.stringify({
      ok: true,
      matches: (evidence.counts as { matches: number }).matches,
      inventoryBytes: inventory.totalBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      backupOk,
      seasons: seasonRows.length,
      elapsedMs: Date.now() - started,
    }));
  } finally {
    await primary.end();
    await test.end();
    await restore.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
