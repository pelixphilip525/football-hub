import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { bulkPersistMatches } from "@/lib/ingestion/persistence/bulk-match-persist";
import { batchInsertClubsWithProfiles } from "@/lib/ingestion/persistence/batch-club-insert";
import { classifyWriteRetry } from "@/lib/ingestion/resume";

const runLive = Boolean(
  process.env.TEST_DATABASE_URL?.trim() &&
    process.env.TEST_DATABASE_DIRECT_URL?.trim() &&
    process.env.DATABASE_DIRECT_URL?.trim(),
);

async function seasonContext(sql: import("postgres").Sql, prefix: string) {
  const country = await sql`select id::text from core.countries limit 1`;
  const countryId = String(country[0]!.id);
  const season = await sql`
    insert into core.seasons (label, start_year, end_year)
    values (${`${prefix}-s`}, 2091, 2092)
    on conflict (label) do update set start_year = excluded.start_year
    returning id::text
  `;
  const seasonRowId = String(season[0]!.id);
  const existingSeason = await sql`
    select id::text from core.seasons where label = ${`${prefix}-s`} limit 1
  `;
  expect(String(existingSeason[0]?.id)).toBe(seasonRowId);

  const compEnt = await sql`
    insert into core.entity_registry (entity_kind, canonical_key, display_name)
    values ('competition', ${`competition:${prefix}`}, ${`${prefix} league`})
    on conflict (canonical_key) do update set display_name = excluded.display_name
    returning id::text
  `;
  const comp = await sql`
    insert into core.competitions (entity_id, slug, name, competition_type, country_id)
    values (${compEnt[0]!.id}::uuid, ${`${prefix}-league`}, ${`${prefix} league`}, 'league', ${countryId}::uuid)
    on conflict (slug) do update set name = excluded.name
    returning id::text
  `;
  const cs = await sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${comp[0]!.id}::uuid, ${seasonRowId}::uuid, ${`${prefix} 2091`}, false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  const reusedCs = await sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${comp[0]!.id}::uuid, ${seasonRowId}::uuid, ${`${prefix} 2091`}, false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  expect(String(reusedCs[0]!.id)).toBe(String(cs[0]!.id));
  return { countryId, seasonId: String(cs[0]!.id) };
}

describe.runIf(runLive)("phase 6.4a isolated TEST match integration", () => {
  it("covers historical identity, bulk persist, scores, isolation, rollback", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const prefix = `p64a_${Date.now().toString(36)}`;
    try {
      expect(primary.identity.hostFingerprint).not.toBe(test.identity.hostFingerprint);
      const pDb = await primary.sql`select current_database() as db`;
      const tDb = await test.sql`select current_database() as db`;
      expect(String(pDb[0]?.db)).toBeTruthy();
      expect(String(tDb[0]?.db)).toBeTruthy();

      const ctx = await seasonContext(test.sql, prefix);
      const clubs = await batchInsertClubsWithProfiles({
        sql: test.sql,
        rows: [
          { name: `${prefix} Home`, slug: `${prefix}-home`, countryId: ctx.countryId },
          { name: `${prefix} Away`, slug: `${prefix}-away`, countryId: ctx.countryId },
        ],
      });
      expect(clubs.insertedTeams).toBe(2);
      expect(clubs.insertedProfiles).toBe(2);
      const homeId = clubs.teamIds[0]!;
      const awayId = clubs.teamIds[1]!;
      await test.sql`
        insert into core.competition_participants (competition_season_id, team_id, status)
        values (${ctx.seasonId}::uuid, ${homeId}::uuid, 'active'),
               (${ctx.seasonId}::uuid, ${awayId}::uuid, 'active')
        on conflict (competition_season_id, team_id) do nothing
      `;

      const dateOnly = {
        competitionSeasonId: ctx.seasonId,
        homeTeamId: homeId,
        awayTeamId: awayId,
        status: "finished",
        kickoffAt: "2091-08-17",
        kickoffPrecision: "date" as const,
        homeScoreFt: 2,
        awayScoreFt: 1,
        providerCode: "manual",
        externalId: `${prefix}-m1`,
      };
      const exact = {
        competitionSeasonId: ctx.seasonId,
        homeTeamId: awayId,
        awayTeamId: homeId,
        status: "finished",
        kickoffAt: "2091-08-24T15:00:00.000Z",
        kickoffPrecision: "exact" as const,
        homeScoreFt: 0,
        awayScoreFt: 0,
        providerCode: "manual",
        externalId: `${prefix}-m2`,
      };
      const missingScore = {
        competitionSeasonId: ctx.seasonId,
        homeTeamId: homeId,
        awayTeamId: awayId,
        status: "scheduled",
        kickoffAt: "2091-08-31",
        kickoffPrecision: "date" as const,
        providerCode: "manual",
        externalId: `${prefix}-m3`,
      };
      const sameTeamsLater = {
        competitionSeasonId: ctx.seasonId,
        homeTeamId: homeId,
        awayTeamId: awayId,
        status: "finished",
        kickoffAt: "2091-12-01",
        kickoffPrecision: "date" as const,
        homeScoreFt: 1,
        awayScoreFt: 1,
        providerCode: "manual",
        externalId: `${prefix}-m4`,
      };
      const rescheduledDistinct = {
        competitionSeasonId: ctx.seasonId,
        homeTeamId: awayId,
        awayTeamId: homeId,
        status: "postponed",
        kickoffAt: "2091-09-07T18:00:00.000Z",
        kickoffPrecision: "exact" as const,
        providerCode: "manual",
        externalId: `${prefix}-m5`,
      };
      const duplicateSource = { ...dateOnly, externalId: `${prefix}-m1-dup` };
      const ambiguousUnknown = {
        competitionSeasonId: ctx.seasonId,
        homeTeamId: homeId,
        awayTeamId: awayId,
        kickoffPrecision: "unknown" as const,
      };

      const first = await bulkPersistMatches({
        sql: test.sql,
        rows: [
          dateOnly,
          exact,
          missingScore,
          sameTeamsLater,
          rescheduledDistinct,
          duplicateSource,
          ambiguousUnknown,
        ],
        chunkSize: 10,
        phaseLabel: "6.4a-test",
      });
      expect(first.sqlRoundTrips).toBeGreaterThan(0);
      expect(first.inserted).toBeGreaterThanOrEqual(4);
      expect(first.deferred.some((d) => d.reason === "unknown_kickoff_without_provider_id")).toBe(
        true,
      );

      const dateRow = await test.sql`
        select kickoff_precision, kickoff_at::text as ko
        from matches.matches where id = ${first.matchIds[0]}::uuid
      `;
      expect(String(dateRow[0]?.kickoff_precision)).toBe("date");

      const replay = await bulkPersistMatches({
        sql: test.sql,
        rows: [dateOnly, exact],
        chunkSize: 10,
        phaseLabel: "6.4a-test",
      });
      expect(replay.inserted).toBe(0);
      expect(replay.unchanged).toBe(2);
      expect(replay.matchIds[0]).toBe(first.matchIds[0]);

      const empty = await bulkPersistMatches({ sql: test.sql, rows: [] });
      expect(empty.sqlRoundTrips).toBe(0);

      const beforeMatches = await test.sql`select count(*)::int as n from matches.matches`;
      const rolled = await bulkPersistMatches({
        sql: test.sql,
        rows: [
          {
            competitionSeasonId: "00000000-0000-0000-0000-000000000000",
            homeTeamId: homeId,
            awayTeamId: awayId,
            kickoffAt: "2091-10-01",
            kickoffPrecision: "date",
            providerCode: "manual",
            externalId: `${prefix}-fk`,
          },
        ],
      });
      const afterMatches = await test.sql`select count(*)::int as n from matches.matches`;
      expect(Number(afterMatches[0]?.n)).toBe(Number(beforeMatches[0]?.n));
      expect(rolled.failed).toBeGreaterThan(0);

      expect(
        classifyWriteRetry({
          error: new Error("CONNECT_TIMEOUT"),
          durableCheckpointCompleted: true,
          durableRowVerified: null,
        }),
      ).toBe("skip_already_committed");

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
