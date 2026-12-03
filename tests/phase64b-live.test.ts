import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { bulkPersistMatches } from "@/lib/ingestion/persistence/bulk-match-persist";
import { batchInsertClubsWithProfiles } from "@/lib/ingestion/persistence/batch-club-insert";
import { formatMatchKickoff } from "@/lib/football/kickoff-display";

const runLive = Boolean(
  process.env.TEST_DATABASE_URL?.trim() &&
    process.env.TEST_DATABASE_DIRECT_URL?.trim() &&
    process.env.DATABASE_DIRECT_URL?.trim(),
);

describe.runIf(runLive)("phase 6.4b isolated TEST secondary fixtures", () => {
  it("persists split-stage date-only matches and missing FT without reaching primary", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const prefix = `p64b_${Date.now().toString(36)}`;
    try {
      expect(primary.identity.hostFingerprint).not.toBe(test.identity.hostFingerprint);
      const country = await test.sql`select id::text from core.countries limit 1`;
      const season = await test.sql`
        insert into core.seasons (label, start_year, end_year)
        values (${`${prefix}-s`}, 2093, 2094)
        on conflict (label) do update set start_year = excluded.start_year
        returning id::text
      `;
      const ent = await test.sql`
        insert into core.entity_registry (entity_kind, canonical_key, display_name)
        values ('competition', ${`competition:${prefix}`}, ${prefix})
        on conflict (canonical_key) do update set display_name = excluded.display_name
        returning id::text
      `;
      const comp = await test.sql`
        insert into core.competitions (entity_id, slug, name, competition_type, country_id)
        values (${ent[0]!.id}::uuid, ${`${prefix}-league`}, ${prefix}, 'league', ${country[0]!.id}::uuid)
        on conflict (slug) do update set name = excluded.name
        returning id::text
      `;
      const cs = await test.sql`
        insert into core.competition_seasons (competition_id, season_id, name, is_current)
        values (${comp[0]!.id}::uuid, ${season[0]!.id}::uuid, ${`${prefix} 2093`}, false)
        on conflict (competition_id, season_id) do update set name = excluded.name
        returning id::text
      `;
      const clubs = await batchInsertClubsWithProfiles({
        sql: test.sql,
        rows: [
          { name: `${prefix} Home`, slug: `${prefix}-home`, countryId: String(country[0]!.id) },
          { name: `${prefix} Away`, slug: `${prefix}-away`, countryId: String(country[0]!.id) },
        ],
      });
      const regular = await bulkPersistMatches({
        sql: test.sql,
        rows: [
          {
            competitionSeasonId: String(cs[0]!.id),
            homeTeamId: clubs.teamIds[0]!,
            awayTeamId: clubs.teamIds[1]!,
            status: "finished",
            kickoffAt: "2093-08-10T00:00:00.000Z",
            kickoffPrecision: "date",
            roundName: "Regular Season",
            homeScoreFt: 1,
            awayScoreFt: 0,
            providerCode: "openfootball",
            externalId: `${prefix}-reg`,
          },
          {
            competitionSeasonId: String(cs[0]!.id),
            homeTeamId: clubs.teamIds[0]!,
            awayTeamId: clubs.teamIds[1]!,
            status: "scheduled",
            kickoffAt: "2094-04-01T00:00:00.000Z",
            kickoffPrecision: "date",
            roundName: "Championship Round",
            providerCode: "openfootball",
            externalId: `${prefix}-split`,
          },
        ],
        chunkSize: 10,
        phaseLabel: "6.4b-test",
      });
      expect(regular.inserted).toBe(2);
      const split = await test.sql`
        select status, home_score_ft, away_score_ft, round_name, kickoff_precision
        from matches.matches m
        left join matches.match_scores s on s.match_id = m.id
        where m.id = ${regular.matchIds[1]}::uuid
      `;
      expect(String(split[0]?.round_name)).toBe("Championship Round");
      expect(split[0]?.home_score_ft).toBeNull();
      expect(String(split[0]?.kickoff_precision)).toBe("date");
      expect(
        formatMatchKickoff({
          kickoffAt: "2094-04-01T00:00:00.000Z",
          kickoffPrecision: "date",
        }).showTime,
      ).toBe(false);
      const primaryHits = await primary.sql`
        select count(*)::int as n from core.teams where slug like ${`${prefix}%`}
      `;
      expect(Number(primaryHits[0]?.n)).toBe(0);
    } finally {
      await primary.end();
      await test.end();
    }
  }, 180_000);
});
