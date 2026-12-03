/**
 * Read-only Phase 6.4D.1 baseline, capacity, schema, and quality backlog.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertAllPhase64d1Approvals } from "./phase64d1/approvals";
import { EXPECTED_BASELINE, PHASE64D1_MAX_STORAGE_BYTES } from "./phase64d1/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  const approvals = assertAllPhase64d1Approvals();
  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth") || !testHost.includes("holy-rice") || !primaryHost.includes("blue-frog")) {
    throw new Error("target mismatch");
  }
  const pooled = postgres(process.env.TEST_DATABASE_URL!, {
    max: 1,
    connect_timeout: 20,
    idle_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    const testDirect = await test.sql`select current_database() as db`;
    const testPooled = await pooled`select current_database() as db`;
    const counts = await primary.sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.regions) as regions,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.seasons) as core_seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind='club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.teams t where t.team_kind='club' and not exists (select 1 from core.club_profiles p where p.team_id=t.id)) as missing_profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from matches.matches m where not exists (
          select 1 from matches.match_scores s where s.match_id=m.id and s.home_score_ft is not null and s.away_score_ft is not null
        )) as fixtures_without_ft,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_positions) as player_positions,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.coach_nationalities) as coach_nationalities,
        (select count(*)::int from core.player_season_memberships) as player_memberships,
        (select count(*)::int from core.coach_appointments) as coach_appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status='open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status='resolved') as resolved_conflicts,
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type='BASE TABLE') as application_tables,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const actual = Object.fromEntries(Object.entries(counts[0]!).map(([k, v]) => [k, Number(v)]));
    const e = EXPECTED_BASELINE;
    const pairs: Array<[string, number, number]> = [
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
      ["fixtures_without_ft", actual.fixtures_without_ft, e.fixturesWithoutFt],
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
      ["database_bytes", actual.database_bytes, e.databaseBytes],
    ];
    const diffs = pairs.filter(([, a, exp]) => a !== exp).map(([k, a, exp]) => `${k}: ${a} expected ${exp}`);
    const schema = await primary.sql`
      select
        (select is_nullable from information_schema.columns
          where table_schema='core' and table_name='competitions' and column_name='country_id') as competition_country_nullable,
        (select count(*)::int from information_schema.columns
          where table_schema='matches' and table_name='matches'
            and column_name in ('round_name','stage_id','is_neutral_venue')) as match_stage_columns,
        (select count(*)::int from information_schema.columns
          where table_schema='matches' and table_name='match_scores'
            and column_name in ('home_score_ft','home_score_et','home_score_pen','winner_team_id')) as score_columns,
        (select count(*)::int from information_schema.tables
          where table_schema='core' and table_name in ('competition_stages','competition_groups')) as stage_tables
    `;
    const confederations = await primary.sql`select code, name from core.confederations order by code`;
    const saudi = await primary.sql`
      select s.label, count(distinct cp.team_id)::int as participants, count(m.id)::int as matches
      from core.competitions c
      join core.competition_seasons cs on cs.competition_id = c.id
      join core.seasons s on s.id = cs.season_id
      left join core.competition_participants cp on cp.competition_season_id = cs.id
      left join matches.matches m on m.competition_season_id = cs.id
      where c.slug = 'pro-league' and c.is_archived = false
      group by s.label
      order by s.label
    `;
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as b`;
    let restoreInventory: Record<string, unknown> = { skipped: true };
    const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
    const restoreHost = restoreUrl ? parseEndpointIdentity(restoreUrl).hostFingerprint : "";
    if (restoreUrl) {
      const sql = postgres(restoreUrl, { max: 1, connect_timeout: 30, idle_timeout: 10, onnotice: () => undefined });
      try {
        const dbs = await sql`
          select datname, pg_database_size(datname)::bigint as bytes
          from pg_database where datistemplate = false order by datname
        `;
        restoreInventory = {
          hostFingerprint: restoreHost,
          databases: dbs.map((d) => ({ name: String(d.datname), sqlBytes: Number(d.bytes) })),
          sqlBytesSum: dbs.reduce((s, d) => s + Number(d.bytes), 0),
          partialDatabasePreserved: "football_hub_phase64b_secondary_restore",
        };
      } finally {
        await sql.end({ timeout: 5 });
      }
    }
    const restoreSum = Number((restoreInventory as { sqlBytesSum?: number }).sqlBytesSum ?? 0);
    const primaryBytes = actual.database_bytes;
    const testBytes = Number(testSize[0]?.b ?? 0);
    const projected = primaryBytes + PHASE64D1_MAX_STORAGE_BYTES + primaryBytes;
    const storagePlanningBytes = primaryBytes + testBytes + restoreSum + PHASE64D1_MAX_STORAGE_BYTES;
    const continentalSchemaOk =
      String(schema[0]?.competition_country_nullable) === "YES" &&
      Number(schema[0]?.match_stage_columns) === 3 &&
      Number(schema[0]?.score_columns) === 4 &&
      Number(schema[0]?.stage_tables) === 2;
    const branchThreat = false;
    const computeKnown = false;
    const gateF = {
      ok: diffs.length === 0 && continentalSchemaOk && !branchThreat && computeKnown,
      storagePlanningBytes,
      projectedPrimaryPlusGrowthPlusRestoreCopy: projected,
      ownerStorageLimitBytes: 1_073_741_824,
      sqlIsNotBillableStorage: true,
      computeHoursKnown: false,
      blocker: computeKnown
        ? null
        : "Current Neon compute-hour consumption is not available from SQL. The December 2 usage figure is not reused. Production import stays stopped until the owner supplies current Console compute and project storage.",
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(
      join(OPS, "phase64d1-capacity-evidence.json"),
      JSON.stringify(
        {
          phase: "6.4d.1",
          at: new Date().toISOString(),
          approvals,
          ownerPlan: {
            monthlyUsd: 0,
            storageBytes: 1_073_741_824,
            computeHours: 100,
            autoscaling: "0.25-2 CU",
            branches: 10,
            existingBranches: 3,
            plan: "Free",
            evidenceDate: "2026-12-02",
          },
          targets: { primaryHost, testHost, restoreHost, testDatabase: String(testDirect[0]?.db) },
          pooledTestDatabase: String(testPooled[0]?.db),
          baselineDiffs: diffs,
          primarySqlBytes: primaryBytes,
          testSqlBytes: testBytes,
          restoreInventory,
          estimatedNewRestoreSqlBytes: primaryBytes,
          projectedImportGrowthBytes: PHASE64D1_MAX_STORAGE_BYTES,
          branchExpiration: {
            production: "never",
            test: "about 13 days from 2026-12-02 screenshots",
            restore: "about 14 days from 2026-12-02 screenshots",
            threatensThisRun: branchThreat,
          },
          continentalSchema: schema[0],
          confederations,
          gateF,
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(OPS, "phase64d1-quality-backlog.json"),
      JSON.stringify(
        {
          phase: "6.4d.1",
          correctionsAuthorized: false,
          items: [
            { item: "fixtures without verified FT", count: actual.fixtures_without_ft, action: "document only" },
            { item: "legacy PL exact-midnight kickoffs", count: 380, action: "not repaired" },
            { item: "unstored European domestic round names", action: "not backfilled" },
            {
              item: "Saudi season label 2024 versus 2024/25",
              evidence: saudi,
              action: "do not merge or delete either competition season",
            },
            { item: "players without positions", count: e.players - e.playerPositions, action: "document only" },
            { item: "incomplete biographies", action: "not collected in this phase" },
            { item: "coach appointment overlaps", action: "not corrected" },
            { item: "stadium AF 1374", status: "open", action: "not resolved" },
          ],
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(OPS, "phase64d1-competition-format-audit.json"),
      JSON.stringify(
        {
          phase: "6.4d.1",
          migrationRequired: !continentalSchemaOk,
          countryNullable: String(schema[0]?.competition_country_nullable) === "YES",
          note: "A UEFA competition can be stored with country_id null and an optional confederation. No domestic country is assigned. round_name, stage_id, is_neutral_venue, competition_stages, competition_groups, and ET/penalty score columns already exist. There is no match-leg or aggregate-score column; legs stay separate matches.",
          confederations,
        },
        null,
        2,
      ),
    );
    console.log(JSON.stringify({ ok: diffs.length === 0, diffs, gateF, continentalSchemaOk, gateA: primaryHost !== testHost }, null, 2));
    if (diffs.length || !continentalSchemaOk) process.exit(2);
  } finally {
    await pooled.end({ timeout: 5 });
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
