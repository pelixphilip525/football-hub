import { describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-local";

loadLocalEnv();

import { openDatabaseTarget } from "@/lib/db/target-client";
import { bulkPersistMatches } from "@/lib/ingestion/persistence/bulk-match-persist";
import { persistOfficialStandings, resolveSyncTeam } from "@/lib/ingestion/current-season-sync";

const hasTest = Boolean(process.env.TEST_DATABASE_URL?.trim()) && Boolean(process.env.TEST_DATABASE_DIRECT_URL?.trim());

describe("current season sync persistence", () => {
  // A solo run finished in about 38s. In the unit project it shared TEST with the integration fork and passed 60s.
  it.runIf(hasTest)("inserts, replays, updates, recovers, and rolls back on isolated TEST", async () => {
    const test = openDatabaseTarget({
      kind: "test",
      pooledUrl: process.env.TEST_DATABASE_URL!.trim(),
      directUrl: process.env.TEST_DATABASE_DIRECT_URL!.trim(),
      enforceTestIsolation: true,
    });
    const prefix = `fh-sync-verify-${Date.now().toString(36)}`;
    const before = await test.sql<Array<{ teams: number; matches: number }>>`
      select
        (select count(*)::int from core.teams) as teams,
        (select count(*)::int from matches.matches) as matches`;
    try {
      await test.sql.begin(async (tx) => {
        const sql = tx as unknown as import("postgres").Sql;
        const country = await sql<Array<{ id: string }>>`select id::text from core.countries limit 1`;
        const countryId = country[0]?.id;
        expect(countryId).toBeTruthy();
        const season = await sql<Array<{ id: string }>>`
          insert into core.seasons (label, start_year, end_year)
          values (${`${prefix}-s`}, 2094, 2095)
          returning id::text`;
        const registry = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('competition', ${`competition:${prefix}`}, ${prefix})
          returning id::text`;
        const competition = await sql<Array<{ id: string }>>`
          insert into core.competitions (entity_id, slug, name, competition_type, country_id)
          values (${registry[0]!.id}::uuid, ${`${prefix}-league`}, ${prefix}, 'league', ${countryId}::uuid)
          returning id::text`;
        const competitionSeason = await sql<Array<{ id: string }>>`
          insert into core.competition_seasons (competition_id, season_id, name, is_current)
          values (${competition[0]!.id}::uuid, ${season[0]!.id}::uuid, ${prefix}, false)
          returning id::text`;
        const home = await sql<Array<{ id: string; entity_id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('club', ${`club:${prefix}-home`}, ${`${prefix} Home`})
          returning id::text`;
        const away = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('club', ${`club:${prefix}-away`}, ${`${prefix} Away`})
          returning id::text`;
        const twinA = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('club', ${`club:${prefix}-twin-a`}, ${`${prefix} Twin`})
          returning id::text`;
        const twinB = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('club', ${`club:${prefix}-twin-b`}, ${`${prefix} Twin`})
          returning id::text`;
        const homeTeam = await sql<Array<{ id: string }>>`
          insert into core.teams (entity_id, team_kind, slug, name, country_id, status)
          values (${home[0]!.id}::uuid, 'club', ${`${prefix}-home`}, ${`${prefix} Home`}, ${countryId}::uuid, 'active')
          returning id::text`;
        const awayTeam = await sql<Array<{ id: string }>>`
          insert into core.teams (entity_id, team_kind, slug, name, status)
          values (${away[0]!.id}::uuid, 'club', ${`${prefix}-away`}, ${`${prefix} Away`}, 'active')
          returning id::text`;
        await sql`
          insert into core.teams (entity_id, team_kind, slug, name, status)
          values (${twinA[0]!.id}::uuid, 'club', ${`${prefix}-twin-a`}, ${`${prefix} Twin`}, 'active')`;
        await sql`
          insert into core.teams (entity_id, team_kind, slug, name, status)
          values (${twinB[0]!.id}::uuid, 'club', ${`${prefix}-twin-b`}, ${`${prefix} Twin`}, 'active')`;
        const seasonId = competitionSeason[0]!.id;
        const kickoff = "2094-08-12T15:00:00.000Z";
        const inserted = await bulkPersistMatches({
          sql,
          phaseLabel: "current-season-sync",
          rows: [{
            competitionSeasonId: seasonId,
            homeTeamId: homeTeam[0]!.id,
            awayTeamId: awayTeam[0]!.id,
            status: "scheduled",
            kickoffAt: kickoff,
            kickoffPrecision: "exact",
            providerCode: "football_data",
            externalId: `${prefix}-new`,
          }],
        });
        expect(inserted.inserted).toBe(1);
        expect(inserted.matchIds).toHaveLength(1);

        const replay = await bulkPersistMatches({
          sql,
          phaseLabel: "current-season-sync",
          rows: [{
            competitionSeasonId: seasonId,
            homeTeamId: homeTeam[0]!.id,
            awayTeamId: awayTeam[0]!.id,
            status: "scheduled",
            kickoffAt: kickoff,
            kickoffPrecision: "exact",
            providerCode: "football_data",
            externalId: `${prefix}-new`,
          }],
        });
        expect(replay.inserted).toBe(0);
        expect(replay.unchanged).toBe(1);
        const matchCount = await sql<Array<{ n: number }>>`
          select count(*)::int as n from matches.matches
          where home_team_id = ${homeTeam[0]!.id}::uuid and away_team_id = ${awayTeam[0]!.id}::uuid`;
        expect(matchCount[0]?.n).toBe(1);

        const finished = await bulkPersistMatches({
          sql,
          phaseLabel: "current-season-sync",
          rows: [{
            competitionSeasonId: seasonId,
            homeTeamId: homeTeam[0]!.id,
            awayTeamId: awayTeam[0]!.id,
            status: "finished",
            kickoffAt: kickoff,
            kickoffPrecision: "exact",
            homeScoreFt: 2,
            awayScoreFt: 1,
            providerCode: "football_data",
            externalId: `${prefix}-new`,
          }],
        });
        expect(finished.updated).toBe(1);
        expect(finished.inserted).toBe(0);
        const score = await sql<Array<{ status: string; home_ft: number; away_ft: number }>>`
          select m.status, s.home_score_ft as home_ft, s.away_score_ft as away_ft
          from matches.matches m
          join matches.match_scores s on s.match_id = m.id
          where m.id = ${inserted.matchIds[0]}::uuid`;
        expect(score[0]).toMatchObject({ status: "finished", home_ft: 2, away_ft: 1 });

        const preserved = await bulkPersistMatches({
          sql,
          phaseLabel: "current-season-sync",
          rows: [{
            competitionSeasonId: seasonId,
            homeTeamId: homeTeam[0]!.id,
            awayTeamId: awayTeam[0]!.id,
            status: "scheduled",
            kickoffAt: kickoff,
            kickoffPrecision: "exact",
            providerCode: "football_data",
            externalId: `${prefix}-new`,
          }],
        });
        expect(preserved.updated).toBe(0);
        expect(preserved.unchanged).toBe(1);
        const kept = await sql<Array<{ home_ft: number; away_ft: number; status: string }>>`
          select m.status, s.home_score_ft as home_ft, s.away_score_ft as away_ft
          from matches.matches m join matches.match_scores s on s.match_id = m.id
          where m.id = ${inserted.matchIds[0]}::uuid`;
        expect(kept[0]).toMatchObject({ status: "finished", home_ft: 2, away_ft: 1 });

        const unmapped = await sql<Array<{ id: string }>>`
          insert into matches.matches (
            competition_season_id, home_team_id, away_team_id, status, kickoff_at, kickoff_precision
          ) values (
            ${seasonId}::uuid, ${awayTeam[0]!.id}::uuid, ${homeTeam[0]!.id}::uuid,
            'scheduled', '2094-08-19T15:00:00.000Z', 'exact'
          ) returning id::text`;
        const recovered = await bulkPersistMatches({
          sql,
          phaseLabel: "current-season-sync",
          rows: [{
            competitionSeasonId: seasonId,
            homeTeamId: awayTeam[0]!.id,
            awayTeamId: homeTeam[0]!.id,
            status: "scheduled",
            kickoffAt: "2094-08-19T15:00:00.000Z",
            kickoffPrecision: "exact",
            providerCode: "football_data",
            externalId: `${prefix}-recovered`,
          }],
        });
        expect(recovered.inserted).toBe(0);
        const mapping = await sql<Array<{ n: number }>>`
          select count(*)::int as n from ingestion.external_entity_ids
          where provider_code = 'football_data' and entity_kind = 'match' and external_id = ${`${prefix}-recovered`}`;
        expect(mapping[0]?.n).toBe(1);
        const recoveredMatches = await sql<Array<{ n: number }>>`
          select count(*)::int as n from matches.matches where id = ${unmapped[0]!.id}::uuid`;
        expect(recoveredMatches[0]?.n).toBe(1);

        const ambiguous = await resolveSyncTeam(sql, `${prefix}-ambiguous`, { name: `${prefix} Twin`, countryIso2: null });
        expect(ambiguous).toEqual({ id: null, reason: "ambiguous_team" });
        const missing = await resolveSyncTeam(sql, `${prefix}-missing`);
        expect(missing).toEqual({ id: null, reason: "unresolved_team" });
        const created = await resolveSyncTeam(sql, `${prefix}-created`, { name: `${prefix} New Club`, countryIso2: null });
        expect(created.reason).toBe("created");
        expect(created.id).toBeTruthy();

        const standings = await persistOfficialStandings(sql, {
          competitionSeasonId: seasonId,
          payload: {
            standings: [{
              table: [{
                position: 1, playedGames: 1, won: 1, draw: 0, lost: 0,
                goalsFor: 2, goalsAgainst: 1, goalDifference: 1, points: 3,
                team: { id: `${prefix}-home-ext` },
              }],
            }],
          },
          resolveTeamId: async (externalId) => externalId === `${prefix}-home-ext` ? homeTeam[0]!.id : null,
        });
        expect(standings).toEqual({ applied: true, reason: "official_standings" });
        const blocked = await persistOfficialStandings(sql, {
          competitionSeasonId: seasonId,
          payload: { standings: [{ table: [{ position: 2, team: { id: `${prefix}-unknown` } }] }] },
          resolveTeamId: async () => null,
        });
        expect(blocked).toEqual({ applied: false, reason: "unresolved_team" });
        const points = await sql<Array<{ points: number; played: number }>>`
          select points, played from statistics.standing_rows
          where team_id = ${homeTeam[0]!.id}::uuid`;
        expect(points[0]).toMatchObject({ points: 3, played: 1 });

        throw new Error("ROLLBACK_SYNC_VERIFY");
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "ROLLBACK_SYNC_VERIFY") throw error;
    } finally {
      const after = await test.sql<Array<{ teams: number; matches: number }>>`
        select
          (select count(*)::int from core.teams) as teams,
          (select count(*)::int from matches.matches) as matches`;
      expect(after[0]).toEqual(before[0]);
      await test.end();
    }
  }, 120_000);
});
