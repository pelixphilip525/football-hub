import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import postgres from "postgres";
import { withDatabaseName } from "../src/lib/ingestion/restore-target";
import { EXPECTED_BASELINE } from "./phase64a/scope";

async function main() {
  const url = withDatabaseName(
    process.env.RESTORE_DATABASE_DIRECT_URL!.trim(),
    process.argv[2] || "football_hub_phase63c4c_restore",
  );
  const sql = postgres(url, { max: 1, connect_timeout: 30, onnotice: () => undefined });
  try {
    const appTables = await sql`
      select count(*)::int as c from information_schema.tables
      where table_schema in ('app','core','matches','statistics','history','ingestion','system')
        and table_type = 'BASE TABLE'
    `;
    const counts = await sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.player_season_memberships) as player_memberships,
        (select count(*)::int from core.coach_appointments) as coach_appointments,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
        (select hash from drizzle.__drizzle_migrations order by created_at limit 1) as first_mig,
        (select count(*)::int from information_schema.table_constraints
          where constraint_type = 'FOREIGN KEY'
            and table_schema in ('app','core','matches','statistics','history','ingestion','system')
        ) as foreign_keys
    `;
    const c = Object.fromEntries(Object.entries(counts[0]!).map(([k, v]) => [k, v == null ? null : (typeof v === "number" || typeof v === "bigint" ? Number(v) : String(v))]));
    const e = EXPECTED_BASELINE;
    const footballOk =
      Number(c.countries) === e.countries &&
      Number(c.players) === e.players &&
      Number(c.coaches) === e.coaches &&
      Number(c.player_nationalities) === e.playerNationalities &&
      Number(c.player_memberships) === e.playerMemberships &&
      Number(c.coach_appointments) === e.coachAppointments &&
      Number(c.clubs) === e.clubs &&
      Number(c.profiles) === e.profiles &&
      Number(c.matches) === e.matches &&
      Number(c.scored) === e.fullTimeScores &&
      Number(c.external_ids) === e.externalIds &&
      Number(c.provenance) === e.provenance;
    console.log(
      JSON.stringify(
        {
          applicationTables: Number(appTables[0]?.c ?? 0),
          counts: c,
          footballOk,
        schemaOk: Number(appTables[0]?.c ?? 0) === 78,
        complete: footballOk && Number(appTables[0]?.c ?? 0) === 78,
        note: "Do not DROP. If complete, checksum the dump object and reuse this DB as restore evidence.",
        },
        null,
        2,
      ),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
