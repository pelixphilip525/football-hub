import type postgres from "postgres";
import {
  persistMatchDetail,
  readApiFootballEvents,
  readApiFootballLineups,
  readApiFootballPlayerStatistics,
  readApiFootballStatistics,
} from "./match-detail";

type Sql = postgres.Sql;

export async function persistResolvedFixture(sql: Sql, input: {
  fixtureExternalId: string;
  eventsPayload: unknown;
  statisticsPayload: unknown;
  lineupsPayload: unknown;
  playersPayload: unknown;
}) {
  const matches = await sql<{ id: string }[]>`
    select m.id::text as id
    from ingestion.external_entity_ids e
    join core.entity_registry er on er.id = e.canonical_entity_id
    join matches.matches m on m.id::text = er.metadata->>'matchId'
    where e.provider_code = 'api_football' and e.entity_kind = 'match' and e.external_id = ${input.fixtureExternalId}
    limit 2`;
  if (matches.length !== 1) return { imported: false as const, reason: "match_not_mapped" as const, rows: matches.length };
  const matchId = matches[0]!.id;
  const mapTeam = async (providerId: number) => {
    const rows = await sql<{ id: string }[]>`
      select t.id::text as id
      from ingestion.external_entity_ids e
      join core.teams t on t.entity_id = e.canonical_entity_id
      where e.provider_code = 'api_football' and e.entity_kind in ('club', 'team') and e.external_id = ${String(providerId)}
      limit 2`;
    return rows.length === 1 ? rows[0]!.id : null;
  };
  const mapPlayer = async (providerId: number) => {
    const rows = await sql<{ id: string }[]>`
      select p.id::text as id
      from ingestion.external_entity_ids e
      join core.players p on p.entity_id = e.canonical_entity_id
      where e.provider_code = 'api_football' and e.entity_kind = 'player' and e.external_id = ${String(providerId)}
      limit 2`;
    return rows.length === 1 ? rows[0]!.id : null;
  };
  const events = readApiFootballEvents(input.eventsPayload);
  const statistics = [];
  for (const row of readApiFootballStatistics(input.statisticsPayload)) {
    const teamId = await mapTeam(row.providerTeamId);
    if (teamId) statistics.push({ ...row, teamId });
  }
  const lineups = [];
  for (const row of readApiFootballLineups(input.lineupsPayload)) {
    const teamId = await mapTeam(row.providerTeamId);
    if (!teamId) continue;
    const players = [];
    for (const player of row.players) {
      const playerId = await mapPlayer(player.providerPlayerId);
      if (playerId) players.push({ ...player, playerId });
    }
    lineups.push({ ...row, teamId, players });
  }
  const playerStatistics = [];
  for (const row of readApiFootballPlayerStatistics(input.playersPayload)) {
    const teamId = await mapTeam(row.providerTeamId);
    const playerId = await mapPlayer(row.providerPlayerId);
    if (teamId && playerId) playerStatistics.push({ ...row, teamId, playerId });
  }
  const written = await persistMatchDetail(sql, { matchId, events, statistics, lineups, playerStatistics });
  return { imported: true as const, reason: "persisted" as const, matchId, written, deleted: written.deleted };
}
