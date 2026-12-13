import { describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-local";

loadLocalEnv();

import { openDatabaseTarget } from "@/lib/db/target-client";
import { persistMatchDetail, readApiFootballEvents, readApiFootballLineups, readApiFootballPlayerStatistics, readApiFootballStatistics } from "@/lib/ingestion/persistence/match-detail";

const hasTest = Boolean(process.env.TEST_DATABASE_URL?.trim()) && Boolean(process.env.TEST_DATABASE_DIRECT_URL?.trim());

describe("phase 16A.6 match detail persistence", () => {
  it.runIf(hasTest)("stores a labeled event and statistic on isolated TEST, then rolls back", async () => {
    const test = openDatabaseTarget({
      kind: "test",
      pooledUrl: process.env.TEST_DATABASE_URL!.trim(),
      directUrl: process.env.TEST_DATABASE_DIRECT_URL!.trim(),
      enforceTestIsolation: true,
    });
    const before = await test.sql<Array<{ events: number }>>`select count(*)::int as events from matches.match_events`;
    const prefix = `fh-detail-${Date.now().toString(36)}`;
    try {
      await test.sql.begin(async (tx) => {
        const sql = tx as unknown as import("postgres").Sql;
        const country = await sql<Array<{ id: string }>>`select id::text from core.countries limit 1`;
        const season = await sql<Array<{ id: string }>>`
          insert into core.seasons (label, start_year, end_year) values (${prefix}, 2096, 2097) returning id::text`;
        const registry = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('competition', ${`competition:${prefix}`}, ${prefix}) returning id::text`;
        const competition = await sql<Array<{ id: string }>>`
          insert into core.competitions (entity_id, slug, name, competition_type, country_id)
          values (${registry[0]!.id}::uuid, ${prefix}, ${prefix}, 'league', ${country[0]!.id}::uuid) returning id::text`;
        const competitionSeason = await sql<Array<{ id: string }>>`
          insert into core.competition_seasons (competition_id, season_id, name, is_current)
          values (${competition[0]!.id}::uuid, ${season[0]!.id}::uuid, ${prefix}, false) returning id::text`;
        const homeRegistry = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('club', ${`club:${prefix}-home`}, ${`${prefix} Home`}) returning id::text`;
        const awayRegistry = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('club', ${`club:${prefix}-away`}, ${`${prefix} Away`}) returning id::text`;
        const home = await sql<Array<{ id: string }>>`
          insert into core.teams (entity_id, team_kind, slug, name, country_id, status)
          values (${homeRegistry[0]!.id}::uuid, 'club', ${`${prefix}-home`}, ${`${prefix} Home`}, ${country[0]!.id}::uuid, 'active') returning id::text`;
        const away = await sql<Array<{ id: string }>>`
          insert into core.teams (entity_id, team_kind, slug, name, status)
          values (${awayRegistry[0]!.id}::uuid, 'club', ${`${prefix}-away`}, ${`${prefix} Away`}, 'active') returning id::text`;
        const match = await sql<Array<{ id: string }>>`
          insert into matches.matches (competition_season_id, home_team_id, away_team_id, status)
          values (${competitionSeason[0]!.id}::uuid, ${home[0]!.id}::uuid, ${away[0]!.id}::uuid, 'finished') returning id::text`;
        const playerRegistry = await sql<Array<{ id: string }>>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name)
          values ('player', ${`player:${prefix}`}, ${`${prefix} Player`}) returning id::text`;
        const player = await sql<Array<{ id: string }>>`
          insert into core.players (entity_id, slug, full_name, display_name)
          values (${playerRegistry[0]!.id}::uuid, ${prefix}, ${`${prefix} Player`}, ${`${prefix} Player`}) returning id::text`;
        const events = readApiFootballEvents({ response: [{ time: { elapsed: 12 }, team: { id: 1 }, type: "Goal", detail: "Normal Goal" }] });
        const lineups = readApiFootballLineups({ response: [{ team: { id: 1 }, formation: "4-3-3", startXI: [{ player: { id: 9, number: 9, pos: "F" } }], substitutes: [] }] })
          .map((row) => ({ ...row, teamId: home[0]!.id, players: row.players.map((item) => ({ ...item, playerId: player[0]!.id })) }));
        const playerStatistics = readApiFootballPlayerStatistics({ response: [{ team: { id: 1 }, players: [{ player: { id: 9 }, statistics: [{ games: { minutes: null }, goals: { total: 1 } }] }] }] })
          .map((row) => ({ ...row, teamId: home[0]!.id, playerId: player[0]!.id }));
        const statistics = readApiFootballStatistics({ response: [{ team: { id: 1 }, statistics: [{ type: "Total Shots", value: 4 }, { type: "Ball Possession", value: null }] }] })
          .map((row) => ({ ...row, teamId: home[0]!.id }));
        const written = await persistMatchDetail(sql, { matchId: match[0]!.id, events, statistics, lineups, playerStatistics });
        expect(written.eventsWritten).toBe(1);
        expect(written.lineupsWritten).toBe(1);
        expect(playerStatistics[0]?.minutesPlayed).toBeNull();
        expect(written.deleted).toBe(0);
        const stored = await sql<Array<{ shots: number | null; possession: string | null }>>`
          select shots, possession_pct::text as possession from statistics.team_match_statistics where match_id = ${match[0]!.id}::uuid`;
        expect(stored[0]?.shots).toBe(4);
        expect(stored[0]?.possession).toBeNull();
        await persistMatchDetail(sql, { matchId: match[0]!.id, events: [], statistics: [] });
        const remaining = await sql<Array<{ events: number }>>`
          select count(*)::int as events from matches.match_events where match_id = ${match[0]!.id}::uuid`;
        expect(remaining[0]?.events).toBe(1);
        throw new Error("Rollback");
      });
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("Rollback");
    } finally {
      const after = await test.sql<Array<{ events: number }>>`select count(*)::int as events from matches.match_events`;
      expect(after[0]?.events).toBe(before[0]?.events);
      await test.end();
    }
  }, 120_000);
});
