/**
 * Backfill match_scores for Phase 6.1 OpenFootball fixtures after TX-path fix.
 * Uses cached payload only — no new external API requests.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { getDirectDatabaseUrl } from "../src/lib/db/urls";
import { OPENFOOTBALL_PL } from "./phase61/scope";

function normalizeClubName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function main() {
  if (process.env.OWNER_IMPORT_APPROVAL_TOKEN !== "OWNER_IMPORT_OK") {
    console.log(JSON.stringify({ ok: false, message: "token required" }));
    process.exit(2);
  }
  const raw = JSON.parse(
    await readFile(join(process.cwd(), ".tmp/phase61-payloads/openfootball_en1.json"), "utf8"),
  ) as { data: { matches: Array<Record<string, unknown>> } };
  const matches = raw.data.matches;
  const sql = postgres(getDirectDatabaseUrl(), {
    max: 2,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  let updated = 0;
  let missing = 0;
  try {
    const season = await sql`
      select cs.id
      from core.competition_seasons cs
      join core.seasons s on s.id = cs.season_id
      join core.competitions c on c.id = cs.competition_id
      where s.label = ${OPENFOOTBALL_PL.seasonLabel}
        and c.slug = 'premier-league'
      limit 1
    `;
    const seasonId = season[0] ? String(season[0].id) : null;
    if (!seasonId) throw new Error("historical PL season not found");

    for (const m of matches) {
      const home = String(m.team1 ?? "");
      const away = String(m.team2 ?? "");
      const date = String(m.date ?? "");
      const score = m.score as { ft?: number[]; ht?: number[] } | undefined;
      const ft = score?.ft;
      const ht = score?.ht;
      if (!Array.isArray(ft) || ft.length < 2) continue;
      const rows = await sql`
        select m.id
        from matches.matches m
        join core.teams th on th.id = m.home_team_id
        join core.teams ta on ta.id = m.away_team_id
        where m.competition_season_id = ${seasonId}
          and lower(regexp_replace(th.name, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizeClubName(home)}
          and lower(regexp_replace(ta.name, '[^a-zA-Z0-9]+', ' ', 'g')) = ${normalizeClubName(away)}
          and m.kickoff_at::date = ${date}::date
        limit 1
      `;
      if (!rows[0]) {
        missing += 1;
        continue;
      }
      await sql`
        update matches.match_scores
        set home_score_ft = ${Number(ft[0])},
            away_score_ft = ${Number(ft[1])},
            home_score_ht = ${Array.isArray(ht) ? Number(ht[0]) : null},
            away_score_ht = ${Array.isArray(ht) ? Number(ht[1]) : null},
            updated_at = now()
        where match_id = ${String(rows[0].id)}
      `;
      updated += 1;
    }
    const check = await sql`
      select count(*)::int as scored
      from matches.match_scores
      where home_score_ft is not null
    `;
    console.log(
      JSON.stringify(
        {
          ok: true,
          updated,
          missing,
          scoredRows: Number(check[0]?.scored ?? 0),
          totalMatches: matches.length,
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
