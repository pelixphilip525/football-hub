import type postgres from "postgres";

type Sql = postgres.Sql;

function numeric(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = Number(value.replace("%", "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function statMap(statistics: unknown) {
  const map = new Map<string, number | null>();
  if (!Array.isArray(statistics)) return map;
  for (const item of statistics) {
    if (!item || typeof item !== "object") continue;
    const type = (item as { type?: unknown }).type;
    if (typeof type !== "string" || !type.trim()) continue;
    map.set(type, numeric((item as { value?: unknown }).value));
  }
  return map;
}

export function readApiFootballEvents(payload: unknown) {
  const response = payload && typeof payload === "object" && Array.isArray((payload as { response?: unknown }).response)
    ? (payload as { response: unknown[] }).response
    : [];
  return response.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { time?: { elapsed?: unknown; extra?: unknown }; team?: { id?: unknown }; type?: unknown; detail?: unknown };
    const type = typeof row.type === "string" ? row.type : null;
    if (!type) return [];
    return [{
      eventKey: `${index}:${type}:${row.detail ?? ""}:${row.time?.elapsed ?? "unknown"}`,
      sequence: index + 1,
      eventType: type,
      period: typeof row.detail === "string" ? row.detail : null,
      minute: numeric(row.time?.elapsed),
      extraMinute: numeric(row.time?.extra),
      providerTeamId: typeof row.team?.id === "number" ? row.team.id : null,
    }];
  });
}

export function readApiFootballStatistics(payload: unknown) {
  const response = payload && typeof payload === "object" && Array.isArray((payload as { response?: unknown }).response)
    ? (payload as { response: unknown[] }).response
    : [];
  return response.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { team?: { id?: unknown }; statistics?: unknown };
    if (typeof row.team?.id !== "number") return [];
    const stats = statMap(row.statistics);
    return [{
      providerTeamId: row.team.id,
      possessionPct: stats.get("Ball Possession") ?? null,
      shots: stats.get("Total Shots") ?? null,
      shotsOnTarget: stats.get("Shots on Goal") ?? null,
      passes: stats.get("Total passes") ?? null,
      passAccuracyPct: stats.get("Passes %") ?? null,
      corners: stats.get("Corner Kicks") ?? null,
      fouls: stats.get("Fouls") ?? null,
      yellowCards: stats.get("Yellow Cards") ?? null,
      redCards: stats.get("Red Cards") ?? null,
      offsides: stats.get("Offsides") ?? null,
      expectedGoals: stats.get("expected_goals") ?? null,
    }];
  });
}

export function readApiFootballLineups(payload: unknown) {
  const response = payload && typeof payload === "object" && Array.isArray((payload as { response?: unknown }).response)
    ? (payload as { response: unknown[] }).response
    : [];
  return response.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { team?: { id?: unknown }; formation?: unknown; startXI?: unknown[]; substitutes?: unknown[] };
    if (typeof row.team?.id !== "number") return [];
    const players = [
      ...(Array.isArray(row.startXI) ? row.startXI.map((entry, index) => ({ entry, starter: true, index })) : []),
      ...(Array.isArray(row.substitutes) ? row.substitutes.map((entry, index) => ({ entry, starter: false, index })) : []),
    ].flatMap(({ entry, starter, index }) => {
      if (!entry || typeof entry !== "object") return [];
      const player = (entry as { player?: { id?: unknown; number?: unknown; pos?: unknown } }).player;
      if (typeof player?.id !== "number") return [];
      return [{
        providerPlayerId: player.id,
        starter,
        shirtNumber: numeric(player.number),
        positionCode: typeof player.pos === "string" ? player.pos : null,
        sortOrder: index,
      }];
    });
    return [{
      providerTeamId: row.team.id,
      formation: typeof row.formation === "string" && row.formation.trim() ? row.formation : null,
      players,
    }];
  });
}

export function readApiFootballPlayerStatistics(payload: unknown) {
  const response = payload && typeof payload === "object" && Array.isArray((payload as { response?: unknown }).response)
    ? (payload as { response: unknown[] }).response
    : [];
  return response.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { team?: { id?: unknown }; players?: unknown[] };
    if (typeof row.team?.id !== "number" || !Array.isArray(row.players)) return [];
    return row.players.flatMap((playerRow) => {
      if (!playerRow || typeof playerRow !== "object") return [];
      const player = (playerRow as { player?: { id?: unknown }; statistics?: unknown[] }).player;
      const statistics = (playerRow as { statistics?: unknown[] }).statistics?.[0];
      if (typeof player?.id !== "number" || !statistics || typeof statistics !== "object") return [];
      const stats = statistics as { games?: { minutes?: unknown }; goals?: { total?: unknown; assists?: unknown }; shots?: { total?: unknown } };
      return [{
        providerTeamId: row.team!.id as number,
        providerPlayerId: player.id,
        minutesPlayed: numeric(stats.games?.minutes),
        goals: numeric(stats.goals?.total),
        assists: numeric(stats.goals?.assists),
        shots: numeric(stats.shots?.total),
      }];
    });
  });
}

export async function persistMatchDetail(sql: Sql, input: {
  matchId: string;
  events: ReturnType<typeof readApiFootballEvents>;
  statistics: Array<ReturnType<typeof readApiFootballStatistics>[number] & { teamId: string }>;
  lineups?: Array<ReturnType<typeof readApiFootballLineups>[number] & { teamId: string; players: Array<ReturnType<typeof readApiFootballLineups>[number]["players"][number] & { playerId: string }> }>;
  playerStatistics?: Array<ReturnType<typeof readApiFootballPlayerStatistics>[number] & { teamId: string; playerId: string }>;
}) {
  let eventsWritten = 0;
  for (const event of input.events) {
    await sql`
      insert into matches.match_events (match_id, event_key, sequence, event_type, period, minute, extra_minute)
      values (
        ${input.matchId}::uuid,
        ${event.eventKey},
        ${event.sequence},
        ${event.eventType},
        ${event.period},
        ${event.minute},
        ${event.extraMinute}
      )
      on conflict (match_id, event_key) do update set
        sequence = excluded.sequence,
        event_type = excluded.event_type,
        period = coalesce(excluded.period, matches.match_events.period),
        minute = coalesce(excluded.minute, matches.match_events.minute),
        extra_minute = coalesce(excluded.extra_minute, matches.match_events.extra_minute),
        updated_at = now()`;
    eventsWritten += 1;
  }
  let statisticsWritten = 0;
  for (const row of input.statistics) {
    await sql`
      insert into statistics.team_match_statistics (
        match_id, team_id, possession_pct, shots, shots_on_target, passes, pass_accuracy_pct,
        corners, fouls, yellow_cards, red_cards, offsides, expected_goals, source_kind
      ) values (
        ${input.matchId}::uuid, ${row.teamId}::uuid, ${row.possessionPct}, ${row.shots}, ${row.shotsOnTarget},
        ${row.passes}, ${row.passAccuracyPct}, ${row.corners}, ${row.fouls}, ${row.yellowCards},
        ${row.redCards}, ${row.offsides}, ${row.expectedGoals}, 'provider'
      )
      on conflict (match_id, team_id) do update set
        possession_pct = coalesce(excluded.possession_pct, statistics.team_match_statistics.possession_pct),
        shots = coalesce(excluded.shots, statistics.team_match_statistics.shots),
        shots_on_target = coalesce(excluded.shots_on_target, statistics.team_match_statistics.shots_on_target),
        passes = coalesce(excluded.passes, statistics.team_match_statistics.passes),
        pass_accuracy_pct = coalesce(excluded.pass_accuracy_pct, statistics.team_match_statistics.pass_accuracy_pct),
        corners = coalesce(excluded.corners, statistics.team_match_statistics.corners),
        fouls = coalesce(excluded.fouls, statistics.team_match_statistics.fouls),
        yellow_cards = coalesce(excluded.yellow_cards, statistics.team_match_statistics.yellow_cards),
        red_cards = coalesce(excluded.red_cards, statistics.team_match_statistics.red_cards),
        offsides = coalesce(excluded.offsides, statistics.team_match_statistics.offsides),
        expected_goals = coalesce(excluded.expected_goals, statistics.team_match_statistics.expected_goals),
        source_kind = 'provider',
        updated_at = now()`;
    statisticsWritten += 1;
  }
  let lineupsWritten = 0;
  for (const lineup of input.lineups ?? []) {
    const rows = await sql<Array<{ id: string }>>`
      insert into matches.match_lineups (match_id, team_id, formation, is_confirmed, is_predicted)
      values (${input.matchId}::uuid, ${lineup.teamId}::uuid, ${lineup.formation}, true, false)
      on conflict (match_id, team_id) do update set
        formation = coalesce(excluded.formation, matches.match_lineups.formation),
        updated_at = now()
      returning id::text`;
    const lineupId = rows[0]?.id;
    if (!lineupId) continue;
    for (const player of lineup.players) {
      await sql`
        insert into matches.match_lineup_players (lineup_id, player_id, is_starter, shirt_number, position_code, sort_order)
        values (${lineupId}::uuid, ${player.playerId}::uuid, ${player.starter}, ${player.shirtNumber}, ${player.positionCode}, ${player.sortOrder})
        on conflict (lineup_id, player_id) do update set
          is_starter = excluded.is_starter,
          shirt_number = coalesce(excluded.shirt_number, matches.match_lineup_players.shirt_number),
          position_code = coalesce(excluded.position_code, matches.match_lineup_players.position_code)`;
    }
    lineupsWritten += 1;
  }
  let playerStatisticsWritten = 0;
  for (const row of input.playerStatistics ?? []) {
    await sql`
      insert into statistics.player_match_statistics (
        match_id, player_id, team_id, minutes_played, goals, assists, shots, source_kind
      ) values (
        ${input.matchId}::uuid, ${row.playerId}::uuid, ${row.teamId}::uuid,
        ${row.minutesPlayed}, ${row.goals}, ${row.assists}, ${row.shots}, 'provider'
      )
      on conflict (match_id, player_id) do update set
        minutes_played = coalesce(excluded.minutes_played, statistics.player_match_statistics.minutes_played),
        goals = coalesce(excluded.goals, statistics.player_match_statistics.goals),
        assists = coalesce(excluded.assists, statistics.player_match_statistics.assists),
        shots = coalesce(excluded.shots, statistics.player_match_statistics.shots),
        updated_at = now()`;
    playerStatisticsWritten += 1;
  }
  return { eventsWritten, statisticsWritten, lineupsWritten, playerStatisticsWritten, deleted: 0 };
}
