/**
 * Read-only Phase 6.4C baseline, capacity, and European gap summary.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertAllPhase64cApprovals } from "./phase64c/approvals";
import { EXPECTED_BASELINE, PHASE64C_MAX_STORAGE_BYTES } from "./phase64c/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  const approvals = assertAllPhase64cApprovals();
  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth") || !testHost.includes("holy-rice")) {
    throw new Error("TEST target mismatch");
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
      ["external_ids", actual.external_ids, e.externalIds],
      ["provenance", actual.provenance, e.provenance],
      ["open_conflicts", actual.open_conflicts, e.openConflicts],
      ["resolved_conflicts", actual.resolved_conflicts, e.resolvedConflicts],
      ["application_tables", actual.application_tables, e.applicationTables],
    ];
    const diffs = pairs.filter(([, a, exp]) => a !== exp).map(([k, a, exp]) => `${k}: ${a} expected ${exp}`);
    const saudi = await primary.sql`
      select c.slug, c.is_archived, e.external_id, e.provider_code
      from ingestion.external_entity_ids e
      join core.entity_registry er on er.id = e.canonical_entity_id
      join core.competitions c on c.entity_id = er.id
      where e.external_id = '307'
    `;
    const gaps = await primary.sql`
      select c.slug, count(*)::int as n
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      where not exists (
        select 1 from matches.match_scores s
        where s.match_id = m.id and s.home_score_ft is not null and s.away_score_ft is not null
      )
      group by c.slug
      order by n desc
    `;
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as b`;
    let restoreInventory: Record<string, unknown> = { skipped: true };
    const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
    if (restoreUrl) {
      const sql = postgres(restoreUrl, { max: 1, connect_timeout: 30, idle_timeout: 10, onnotice: () => undefined });
      try {
        const dbs = await sql`
          select datname, pg_database_size(datname)::bigint as bytes
          from pg_database where datistemplate = false order by datname
        `;
        restoreInventory = {
          hostFingerprint: parseEndpointIdentity(restoreUrl).hostFingerprint,
          databases: dbs.map((d) => ({ name: String(d.datname), sqlBytes: Number(d.bytes) })),
          sqlBytesSum: dbs.reduce((s, d) => s + Number(d.bytes), 0),
        };
      } finally {
        await sql.end({ timeout: 5 });
      }
    }
    await mkdir(OPS, { recursive: true });
    const gateF = diffs.length === 0;
    await writeFile(
      join(OPS, "phase64c-capacity-evidence.json"),
      JSON.stringify(
        {
          phase: "6.4c",
          ownerPlan: { storageBytes: 1073741824, computeHours: 100, branches: 10, plan: "Free" },
          primarySqlBytes: actual.database_bytes,
          testSqlBytes: Number(testSize[0]?.b ?? 0),
          restoreInventory,
          projectedImportGrowthBytes: PHASE64C_MAX_STORAGE_BYTES,
          sqlInventoryIsNotBillableStorage: true,
          branchExpiration: {
            production: "never",
            test: "about 13 days from 2026-12-02 screenshots",
            restore: "about 14 days from 2026-12-02 screenshots",
          },
          gateF: {
            ok: gateF,
            rationale:
              "Primary ~49 MiB plus 20 MiB authorized growth and one additional ~49 MiB restore copy remain under the owner-verified 1 GB even if SQL sizes were fully billable. Child-branch Console storage is still undisplayed.",
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(OPS, "phase64c-european-gap-summary.json"),
      JSON.stringify(
        {
          phase: "6.4c",
          reconciliationAuthorized: false,
          fixturesWithoutVerifiedFt: actual.fixtures_without_ft,
          byCompetition: gaps,
          note: "Read-only. No European score or status updates in 6.4C.",
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify(
        {
          ok: diffs.length === 0,
          diffs,
          testDb: String(testPooled[0]?.db),
          directDb: String(testDirect[0]?.db),
          primarySqlBytes: actual.database_bytes,
          saudi307: saudi,
          gateA: primaryHost !== testHost,
          approvals,
        },
        null,
        2,
      ),
    );
    if (diffs.length) process.exit(2);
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
