/**
 * Phase 6.4B read-only preflight: baseline, capacity, missing FT audit, kickoff audit.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { formatMatchKickoff } from "../src/lib/football/kickoff-display";
import { assertAllPhase64bApprovals, kickoffRepairAuthorized } from "./phase64b/approvals";
import { EXPECTED_BASELINE, PHASE64B_MAX_STORAGE_BYTES } from "./phase64b/scope";
import { extractOpenFootballMatches } from "./phase64b/of-extract";

const OPS = join(process.cwd(), "docs", "ops");
const OF_CACHE = join(process.cwd(), ".tmp", "phase64a-of");

const COUNT_SQL = `
  select
    (select count(*)::int from core.countries) as countries,
    (select count(*)::int from core.regions) as regions,
    (select count(*)::int from core.competitions) as competitions,
    (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
    (select count(*)::int from core.seasons) as core_seasons,
    (select count(*)::int from core.competition_seasons) as competition_seasons,
    (select count(*)::int from core.teams where team_kind = 'club') as clubs,
    (select count(*)::int from core.club_profiles) as profiles,
    (select count(*)::int from core.teams t
      where t.team_kind = 'club'
        and not exists (select 1 from core.club_profiles p where p.team_id = t.id)) as missing_profiles,
    (select count(*)::int from core.stadiums) as stadiums,
    (select count(*)::int from core.competition_participants) as participants,
    (select count(*)::int from matches.matches) as matches,
    (select count(*)::int from matches.match_scores
      where home_score_ft is not null and away_score_ft is not null) as scored,
    (select count(*)::int from core.players) as players,
    (select count(*)::int from core.coaches) as coaches,
    (select count(*)::int from core.player_positions) as player_positions,
    (select count(*)::int from core.player_nationalities) as player_nationalities,
    (select count(*)::int from core.coach_nationalities) as coach_nationalities,
    (select count(*)::int from core.player_season_memberships) as player_memberships,
    (select count(*)::int from core.coach_appointments) as coach_appointments,
    (select count(*)::int from ingestion.external_entity_ids) as external_ids,
    (select count(*)::int from ingestion.source_provenance) as provenance,
    (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
    (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
    (select count(*)::int from information_schema.tables
      where table_schema in ('app','core','matches','statistics','history','ingestion','system')
        and table_type = 'BASE TABLE') as application_tables,
    (select pg_database_size(current_database())::bigint) as database_bytes
`;

async function main() {
  const approvals = assertAllPhase64bApprovals();
  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth")) throw new Error("Refuse obsolete TEST endpoint");
  if (!testHost.includes("holy-rice-bimtgatl")) throw new Error("TEST host is not ep-holy-rice-bimtgatl");
  if (!primaryHost.includes("blue-frog-bi1rmaxd")) throw new Error("primary host is not ep-blue-frog-bi1rmaxd");

  try {
    const testDirect = await test.sql`select current_database() as db`;
    const pooled = postgres(process.env.TEST_DATABASE_URL!, {
      max: 1,
      idle_timeout: 10,
      connect_timeout: 20,
      onnotice: () => undefined,
    });
    let testPooled: { db?: unknown }[] = [];
    try {
      testPooled = await pooled`select current_database() as db`;
    } finally {
      await pooled.end({ timeout: 5 });
    }
    const primaryCounts = await primary.sql.unsafe(COUNT_SQL);
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as b`;
    const actual = Object.fromEntries(
      Object.entries(primaryCounts[0]!).map(([k, v]) => [k, Number(v)]),
    );
    const e = EXPECTED_BASELINE;
    const diffs: string[] = [];
    const checks: Array<[string, number, number]> = [
      ["countries", actual.countries, e.countries],
      ["regions", actual.regions, e.regions],
      ["competitions", actual.competitions, e.competitions],
      ["active_competitions", actual.active_competitions, e.activeCompetitions],
      ["core_seasons", actual.core_seasons, e.coreSeasons],
      ["competition_seasons", actual.competition_seasons, e.competitionSeasons],
      ["clubs", actual.clubs, e.clubs],
      ["profiles", actual.profiles, e.profiles],
      ["missing_profiles", actual.missing_profiles, e.missingProfiles],
      ["stadiums", actual.stadiums, e.stadiums],
      ["participants", actual.participants, e.participants],
      ["matches", actual.matches, e.matches],
      ["scored", actual.scored, e.fullTimeScores],
      ["players", actual.players, e.players],
      ["coaches", actual.coaches, e.coaches],
      ["player_positions", actual.player_positions, e.playerPositions],
      ["player_nationalities", actual.player_nationalities, e.playerNationalities],
      ["coach_nationalities", actual.coach_nationalities, e.coachNationalities],
      ["player_memberships", actual.player_memberships, e.playerMemberships],
      ["coach_appointments", actual.coach_appointments, e.coachAppointments],
      ["external_ids", actual.external_ids, e.externalIds],
      ["provenance", actual.provenance, e.provenance],
      ["open_conflicts", actual.open_conflicts, e.openConflicts],
      ["resolved_conflicts", actual.resolved_conflicts, e.resolvedConflicts],
      ["application_tables", actual.application_tables, e.applicationTables],
    ];
    for (const [k, a, exp] of checks) if (a !== exp) diffs.push(`${k}: actual ${a} expected ${exp}`);

    let restoreInventory: Record<string, unknown> = { skipped: "RESTORE_DATABASE_DIRECT_URL missing" };
    const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
    if (restoreUrl) {
      const restoreSql = postgres(restoreUrl, {
        max: 1,
        idle_timeout: 20,
        connect_timeout: 30,
        onnotice: () => undefined,
      });
      try {
        const dbs = await restoreSql`
          select datname, pg_database_size(datname)::bigint as bytes
          from pg_database
          where datistemplate = false
          order by datname
        `;
        restoreInventory = {
          hostFingerprint: parseEndpointIdentity(restoreUrl).hostFingerprint,
          databases: dbs.map((d) => ({ name: String(d.datname), sqlBytes: Number(d.bytes) })),
          sqlBytesSum: dbs.reduce((s, d) => s + Number(d.bytes), 0),
        };
      } finally {
        await restoreSql.end({ timeout: 5 });
      }
    }

    const missing = await primary.sql`
      select
        m.id::text,
        m.status,
        m.kickoff_at::text,
        m.kickoff_precision,
        c.slug as competition_slug,
        c.name as competition,
        cs.name as competition_season,
        ht.name as home,
        at.name as away,
        s.home_score_ft,
        s.away_score_ft,
        e.external_id
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      join core.teams ht on ht.id = m.home_team_id
      join core.teams at on at.id = m.away_team_id
      left join matches.match_scores s on s.match_id = m.id
      left join core.entity_registry er on er.metadata->>'matchId' = m.id::text
      left join ingestion.external_entity_ids e
        on e.canonical_entity_id = er.id
       and e.provider_code = 'openfootball'
       and e.entity_kind = 'match'
      where s.home_score_ft is null or s.away_score_ft is null
      order by c.slug, m.kickoff_at
    `;

    const ofIndex = new Map<string, { scorePresentInSource: boolean; sourceStatus: string | null; file: string }>();
    if (existsSync(OF_CACHE)) {
      for (const file of readdirSync(OF_CACHE).filter((f) => f.endsWith(".json") && f !== "commit.json")) {
        const payload = JSON.parse(readFileSync(join(OF_CACHE, file), "utf8"));
        for (const row of extractOpenFootballMatches(payload)) {
          ofIndex.set(row.externalId, {
            scorePresentInSource: row.scorePresentInSource,
            sourceStatus: row.sourceStatus,
            file,
          });
        }
      }
    }

    const missingRows = missing.map((r) => {
      const ext = r.external_id ? String(r.external_id) : null;
      const src = ext ? ofIndex.get(ext) : undefined;
      return {
        matchId: String(r.id),
        competition: String(r.competition),
        competitionSlug: String(r.competition_slug),
        competitionSeason: String(r.competition_season),
        status: String(r.status),
        kickoffAt: r.kickoff_at ? String(r.kickoff_at) : null,
        home: String(r.home),
        away: String(r.away),
        externalId: ext,
        scoreRowExists: r.home_score_ft === null || r.away_score_ft === null || r.home_score_ft === undefined,
        storedFt: { home: r.home_score_ft, away: r.away_score_ft },
        sourceScorePresent: src?.scorePresentInSource ?? null,
        sourceStatus: src?.sourceStatus ?? null,
        sourceFile: src?.file ?? null,
        rootCause:
          src?.scorePresentInSource === true
            ? "ingestion_missed_source_score"
            : src?.scorePresentInSource === false
              ? "source_coverage_no_ft"
              : "source_payload_not_matched",
      };
    });

    const kickoffCandidates = await primary.sql`
      select
        m.id::text,
        m.kickoff_at::text,
        m.kickoff_precision,
        e.external_id,
        (select count(*)::int from matches.match_scores s
          where s.match_id = m.id and s.home_score_ft is not null) as has_ft
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      join core.seasons se on se.id = cs.season_id
      left join core.entity_registry er on er.metadata->>'matchId' = m.id::text
      left join ingestion.external_entity_ids e
        on e.canonical_entity_id = er.id and e.provider_code = 'openfootball' and e.entity_kind = 'match'
      where c.slug = 'premier-league'
        and (se.label = '2024/25' or se.label = '2024-25')
        and m.kickoff_precision = 'exact'
        and m.kickoff_at = date_trunc('day', m.kickoff_at at time zone 'UTC') at time zone 'UTC'
    `;

    const displayContract = formatMatchKickoff({
      kickoffAt: "2024-08-16T00:00:00.000Z",
      kickoffPrecision: "exact",
    });

    const gateF =
      diffs.length === 0 &&
      Number(actual.database_bytes) + PHASE64B_MAX_STORAGE_BYTES < 1_073_741_824 * 0.5;

    await mkdir(OPS, { recursive: true });
    await writeFile(
      join(OPS, "phase64b-capacity-evidence.json"),
      JSON.stringify(
        {
          phase: "6.4b",
          ownerPlan: {
            plan: "Free",
            storageBytes: 1_073_741_824,
            computeHours: 100,
            branches: 10,
            priorDisplayedComputeHours: 3.23,
            priorDisplayedComputeNote: "historical snapshot, not necessarily current",
          },
          primarySqlBytes: actual.database_bytes,
          testSqlBytes: Number(testSize[0]?.b ?? 0),
          restoreInventory,
          estimatedNewRestoreSqlBytes: actual.database_bytes,
          projectedImportGrowthBytes: PHASE64B_MAX_STORAGE_BYTES,
          sqlInventoryIsNotBillableStorage: true,
          consoleProductionStorageMbNotProjectWide: 42.28,
          branchExpiration: {
            production: "never",
            test: "approximately 13 days from 2026-12-02 screenshots",
            restore: "approximately 14 days from 2026-12-02 screenshots",
          },
          gateF: {
            ok: gateF,
            rationale:
              "Primary SQL ~37 MiB plus 30 MiB authorized growth and a ~39 MiB isolated restore remain well under the owner-verified 1 GB project storage even if SQL were fully billable. Child-branch Console storage still undisplayed. Combined displayed compute 3.23/100 is historical.",
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(OPS, "phase64b-missing-results-audit.json"),
      JSON.stringify(
        {
          phase: "6.4b",
          expectedMissing: 134,
          actualMissing: missingRows.length,
          byCompetition: Object.entries(
            missingRows.reduce<Record<string, number>>((acc, r) => {
              acc[r.competition] = (acc[r.competition] ?? 0) + 1;
              return acc;
            }, {}),
          ),
          byRootCause: Object.entries(
            missingRows.reduce<Record<string, number>>((acc, r) => {
              acc[r.rootCause] = (acc[r.rootCause] ?? 0) + 1;
              return acc;
            }, {}),
          ),
          byStatus: Object.entries(
            missingRows.reduce<Record<string, number>>((acc, r) => {
              acc[r.status] = (acc[r.status] ?? 0) + 1;
              return acc;
            }, {}),
          ),
          records: missingRows,
          proposal: {
            authorized: false,
            doNotConvertToZeroZero: true,
            action: "Separately approved result reconciliation if a verified source later supplies FT scores.",
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(OPS, "phase64b-kickoff-repair-evidence.json"),
      JSON.stringify(
        {
          phase: "6.4b",
          kickoffRepairAuthorized: kickoffRepairAuthorized(),
          candidateCount: kickoffCandidates.length,
          productionCorrectionApplied: false,
          frontendDisplayContract: displayContract,
          candidates: kickoffCandidates.slice(0, 20).map((r) => ({
            id: String(r.id),
            kickoffAt: String(r.kickoff_at),
            precision: String(r.kickoff_precision),
            externalId: r.external_id ? String(r.external_id) : null,
            hasFt: Number(r.has_ft) > 0,
          })),
          note: "Read-only audit. Dedicated token absent or not used; deferred. Do not assume every midnight timestamp is invalid outside this OF date-only set.",
        },
        null,
        2,
      ),
    );

    const evidence = {
      phase: "6.4b-preflight",
      approvals,
      targets: {
        primaryHost,
        testHost,
        testPooledDb: String(testPooled[0]?.db),
        testDirectDb: String(testDirect[0]?.db),
        isolated: primaryHost !== testHost,
      },
      baseline: { actual, expected: e, diffs },
      baselineOk: diffs.length === 0,
      gateA: {
        ok: String(testPooled[0]?.db) === "neondb" && primaryHost !== testHost,
      },
      gateF: gateF,
    };
    await writeFile(join(OPS, "phase64b-preflight-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(
      JSON.stringify(
        {
          ok: diffs.length === 0,
          diffs,
          missingFt: missingRows.length,
          kickoffCandidates: kickoffCandidates.length,
          kickoffRepairAuthorized: kickoffRepairAuthorized(),
          testDb: String(testPooled[0]?.db),
          primarySqlBytes: actual.database_bytes,
        },
        null,
        2,
      ),
    );
    if (diffs.length) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
