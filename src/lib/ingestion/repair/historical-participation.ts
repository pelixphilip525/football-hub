/**
 * Derive missing competition_participants for a historical season from
 * already-imported matches (home/away team IDs). No external API calls.
 */
import type postgres from "postgres";

export type HistoricalParticipationPlan = {
  competitionSlug: string;
  seasonLabel: string;
  competitionSeasonId: string | null;
  matchCount: number;
  distinctTeamCount: number;
  existingParticipantCount: number;
  missingTeamIds: string[];
  expectedInserts: number;
  teamIdsFromMatches: string[];
};

export async function analyzeHistoricalParticipationFromMatches(
  sql: postgres.Sql,
  input: { competitionSlug: string; seasonLabel: string },
): Promise<HistoricalParticipationPlan> {
  const season = await sql<{ id: string }[]>`
    select cs.id
    from core.competition_seasons cs
    join core.competitions c on c.id = cs.competition_id
    join core.seasons s on s.id = cs.season_id
    where c.slug = ${input.competitionSlug}
      and s.label = ${input.seasonLabel}
    limit 1
  `;
  const competitionSeasonId = season[0] ? String(season[0].id) : null;
  if (!competitionSeasonId) {
    return {
      competitionSlug: input.competitionSlug,
      seasonLabel: input.seasonLabel,
      competitionSeasonId: null,
      matchCount: 0,
      distinctTeamCount: 0,
      existingParticipantCount: 0,
      missingTeamIds: [],
      expectedInserts: 0,
      teamIdsFromMatches: [],
    };
  }

  const matchStats = await sql<{ match_count: number; team_count: number }[]>`
    select
      (select count(*)::int from matches.matches m
        where m.competition_season_id = ${competitionSeasonId}::uuid) as match_count,
      (
        select count(*)::int from (
          select m.home_team_id as team_id from matches.matches m
          where m.competition_season_id = ${competitionSeasonId}::uuid
          union
          select m.away_team_id from matches.matches m
          where m.competition_season_id = ${competitionSeasonId}::uuid
        ) u
      ) as team_count
  `;

  const teams = await sql<{ team_id: string }[]>`
    select team_id from (
      select m.home_team_id as team_id from matches.matches m
      where m.competition_season_id = ${competitionSeasonId}::uuid
      union
      select m.away_team_id from matches.matches m
      where m.competition_season_id = ${competitionSeasonId}::uuid
    ) u
    order by team_id
  `;

  const existing = await sql<{ team_id: string }[]>`
    select team_id::text as team_id
    from core.competition_participants
    where competition_season_id = ${competitionSeasonId}::uuid
  `;
  const existingSet = new Set(existing.map((r) => String(r.team_id)));
  const teamIdsFromMatches = teams.map((t) => String(t.team_id));
  const missingTeamIds = teamIdsFromMatches.filter((id) => !existingSet.has(id));

  // Validate FKs: every match team exists
  const badFk = await sql<{ n: number }[]>`
    select count(*)::int as n
    from matches.matches m
    where m.competition_season_id = ${competitionSeasonId}::uuid
      and (
        not exists (select 1 from core.teams t where t.id = m.home_team_id)
        or not exists (select 1 from core.teams t where t.id = m.away_team_id)
      )
  `;
  if (Number(badFk[0]?.n ?? 0) > 0) {
    throw new Error("Historical matches reference missing team identities");
  }

  return {
    competitionSlug: input.competitionSlug,
    seasonLabel: input.seasonLabel,
    competitionSeasonId,
    matchCount: Number(matchStats[0]?.match_count ?? 0),
    distinctTeamCount: Number(matchStats[0]?.team_count ?? 0),
    existingParticipantCount: existing.length,
    missingTeamIds,
    expectedInserts: missingTeamIds.length,
    teamIdsFromMatches,
  };
}

export async function applyHistoricalParticipationRepair(input: {
  sql: postgres.Sql;
  plan: HistoricalParticipationPlan;
  dryRun: boolean;
  batchSize?: number;
}): Promise<{ inserted: number; unchanged: number; failed: number }> {
  if (!input.plan.competitionSeasonId) {
    return { inserted: 0, unchanged: 0, failed: 0 };
  }
  if (input.dryRun) {
    return {
      inserted: input.plan.expectedInserts,
      unchanged: input.plan.existingParticipantCount,
      failed: 0,
    };
  }

  const batchSize = Math.max(1, Math.min(input.batchSize ?? 50, 100));
  let inserted = 0;
  let unchanged = 0;
  let failed = 0;
  const seasonId = input.plan.competitionSeasonId;
  const missing = input.plan.missingTeamIds;

  for (let i = 0; i < missing.length; i += batchSize) {
    const batch = missing.slice(i, i + batchSize);
    try {
      await input.sql.begin(async (tx) => {
        for (const teamId of batch) {
          const existing = await tx`
            select id from core.competition_participants
            where competition_season_id = ${seasonId}::uuid
              and team_id = ${teamId}::uuid
            limit 1
          `;
          if (existing[0]) {
            unchanged += 1;
            continue;
          }
          await tx`
            insert into core.competition_participants (
              competition_season_id, team_id, status
            ) values (
              ${seasonId}::uuid, ${teamId}::uuid, 'active'
            )
          `;
          inserted += 1;
        }
      });
    } catch {
      failed += batch.length;
    }
  }
  return { inserted, unchanged, failed };
}
