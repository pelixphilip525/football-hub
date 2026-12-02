import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import postgres from "postgres";
import { getDirectDatabaseUrl } from "../src/lib/db/urls";

async function main() {
  const sql = postgres(getDirectDatabaseUrl(), {
    max: 1,
    onnotice: () => undefined,
  });
  try {
    const r = await sql`
      select
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores) as scores,
        (select count(*)::int from matches.matches where status = 'finished') as finished,
        (select count(*)::int from matches.match_scores where home_score_ft is not null) as scored,
        (select count(*)::int from core.competitions where short_name = 'SPL') as spl,
        (select count(*)::int from core.teams) as teams,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        pg_database_size(current_database())::bigint as bytes
    `;
    console.log(JSON.stringify(r[0], (_, v) => (typeof v === "bigint" ? Number(v) : v), 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main();
