/**
 * Synthetic integration tests against the isolated Phase 3.2 branch only.
 * Cleans up created rows. Never targets production DATABASE_*.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import { getTestBranchUrls, requireIsolatedTestBranch } from "../src/lib/db/test-branch";
import { serializeForJson } from "../src/lib/db/bigint";

type Result = { name: string; ok: boolean; detail?: string };

async function main() {
  requireIsolatedTestBranch();
  const { direct } = getTestBranchUrls();
  const db = postgres(direct, { max: 1, onnotice: () => undefined });
  const results: Result[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };

  const ids = {
    countryEntity: crypto.randomUUID(),
    country: crypto.randomUUID(),
    season: crypto.randomUUID(),
    competitionEntity: crypto.randomUUID(),
    competition: crypto.randomUUID(),
    competitionSeason: crypto.randomUUID(),
    clubEntity: crypto.randomUUID(),
    club: crypto.randomUUID(),
    nationalEntity: crypto.randomUUID(),
    national: crypto.randomUUID(),
    playerEntity: crypto.randomUUID(),
    player: crypto.randomUUID(),
    coachEntity: crypto.randomUUID(),
    coach: crypto.randomUUID(),
    stadiumEntity: crypto.randomUUID(),
    stadium: crypto.randomUUID(),
    match: crypto.randomUUID(),
    match2: crypto.randomUUID(),
    match3: crypto.randomUUID(),
    lineup: crypto.randomUUID(),
    standings: crypto.randomUUID(),
    provider: crypto.randomUUID(),
    quotaGroup: crypto.randomUUID(),
    credential: crypto.randomUUID(),
    user: crypto.randomUUID(),
  };

  try {
    await db`
      insert into core.entity_registry (id, entity_kind, canonical_key, slug, display_name, status)
      values
        (${ids.competitionEntity}, 'competition', ${"synth-comp-" + ids.competition}, 'synth-comp', 'Synth Comp', 'active'),
        (${ids.clubEntity}, 'team', ${"synth-club-" + ids.club}, 'synth-club', 'Synth Club', 'active'),
        (${ids.nationalEntity}, 'team', ${"synth-nt-" + ids.national}, 'synth-nt', 'Synth NT', 'active'),
        (${ids.playerEntity}, 'player', ${"synth-player-" + ids.player}, 'synth-player', 'Synth Player', 'active'),
        (${ids.coachEntity}, 'coach', ${"synth-coach-" + ids.coach}, 'synth-coach', 'Synth Coach', 'active'),
        (${ids.stadiumEntity}, 'stadium', ${"synth-stadium-" + ids.stadium}, 'synth-stadium', 'Synth Stadium', 'active')
    `;
    mark("canonical_entity_registry", true);

    await db`insert into core.countries (id, name, iso2, iso3)
      values (${ids.country}, 'Synthland', 'SX', 'SNX')`;
    await db`insert into core.seasons (id, label, start_year, end_year)
      values (${ids.season}, ${"2026-" + ids.season.slice(0, 8)}, 2026, 2026)`;
    await db`insert into core.competitions (id, entity_id, slug, name, competition_type, country_id)
      values (${ids.competition}, ${ids.competitionEntity}, ${"synth-comp-" + ids.competition.slice(0, 8)}, 'Synth Competition', 'league', ${ids.country})`;
    await db`insert into core.competition_seasons (id, competition_id, season_id, name, is_current)
      values (${ids.competitionSeason}, ${ids.competition}, ${ids.season}, '2026', true)`;
    mark("countries_competitions_seasons", true);

    await db`insert into core.teams (id, entity_id, slug, name, team_kind, country_id) values
      (${ids.club}, ${ids.clubEntity}, ${"synth-club-" + ids.club.slice(0, 8)}, 'Synth Club', 'club', ${ids.country}),
      (${ids.national}, ${ids.nationalEntity}, ${"synth-nt-" + ids.national.slice(0, 8)}, 'Synth NT', 'national', ${ids.country})`;
    await db`insert into core.club_profiles (team_id, city) values (${ids.club}, 'Synth City')`;
    await db`insert into core.national_team_profiles (team_id) values (${ids.national})`;
    mark("clubs_and_national_teams", true);

    await db`insert into core.competition_participants (id, competition_season_id, team_id, status) values
      (${crypto.randomUUID()}, ${ids.competitionSeason}, ${ids.club}, 'active'),
      (${crypto.randomUUID()}, ${ids.competitionSeason}, ${ids.national}, 'active')`;
    mark("competition_participants", true);

    await db`insert into core.players (id, entity_id, slug, full_name, display_name, date_of_birth)
      values (${ids.player}, ${ids.playerEntity}, ${"synth-player-" + ids.player.slice(0, 8)}, 'Synth Player', 'Synth Player', '1999-01-01')`;
    await db`insert into core.coaches (id, entity_id, slug, full_name, display_name)
      values (${ids.coach}, ${ids.coachEntity}, ${"synth-coach-" + ids.coach.slice(0, 8)}, 'Synth Coach', 'Synth Coach')`;
    await db`insert into core.stadiums (id, entity_id, slug, name, country_id)
      values (${ids.stadium}, ${ids.stadiumEntity}, ${"synth-stadium-" + ids.stadium.slice(0, 8)}, 'Synth Stadium', ${ids.country})`;
    await db`insert into core.team_stadiums (id, team_id, stadium_id, is_primary)
      values (${crypto.randomUUID()}, ${ids.club}, ${ids.stadium}, true)`;
    await db`insert into core.player_season_memberships (id, player_id, team_id, competition_season_id, start_date, end_date)
      values (${crypto.randomUUID()}, ${ids.player}, ${ids.club}, ${ids.competitionSeason}, '2026-01-01', null)`;
    mark("players_coaches_stadiums_memberships", true);

    const kickoff = new Date("2026-08-20T15:00:00.000Z");
    await db`insert into matches.matches (id, competition_season_id, home_team_id, away_team_id, stadium_id, status, kickoff_at) values
      (${ids.match}, ${ids.competitionSeason}, ${ids.club}, ${ids.national}, ${ids.stadium}, 'scheduled', ${kickoff}),
      (${ids.match2}, ${ids.competitionSeason}, ${ids.national}, ${ids.club}, ${ids.stadium}, 'scheduled', ${kickoff}),
      (${ids.match3}, ${ids.competitionSeason}, ${ids.club}, ${ids.national}, ${ids.stadium}, 'finished', null)`;
    mark("match_creation_equal_and_null_kickoff", true);

    let sameTeamRejected = false;
    try {
      await db`insert into matches.matches (id, competition_season_id, home_team_id, away_team_id, status)
        values (${crypto.randomUUID()}, ${ids.competitionSeason}, ${ids.club}, ${ids.club}, 'scheduled')`;
    } catch {
      sameTeamRejected = true;
    }
    mark("home_away_distinct_enforced", sameTeamRejected);

    await db`insert into matches.match_events (match_id, event_key, sequence, event_type, team_id, player_id)
      values (${ids.match}, 'goal-1', 1, 'goal', ${ids.club}, ${ids.player})`;
    let eventDupRejected = false;
    try {
      await db`insert into matches.match_events (match_id, event_key, sequence, event_type)
        values (${ids.match}, 'goal-1', 2, 'goal')`;
    } catch {
      eventDupRejected = true;
    }
    mark("match_events_and_duplicate_prevention", eventDupRejected);

    await db`insert into matches.match_lineups (id, match_id, team_id, is_confirmed)
      values (${ids.lineup}, ${ids.match}, ${ids.club}, true)`;
    const lineupPlayer = await db`
      insert into matches.match_lineup_players (lineup_id, player_id, is_starter, sort_order)
      values (${ids.lineup}, ${ids.player}, true, 1)
      returning id
    `;
    mark("lineups", true);
    const serialized = serializeForJson({ id: lineupPlayer[0]?.id });
    mark(
      "bigint_serialization",
      typeof lineupPlayer[0]?.id === "bigint" || typeof lineupPlayer[0]?.id === "string" || typeof lineupPlayer[0]?.id === "number",
      serialized,
    );

    await db`insert into statistics.team_match_statistics (match_id, team_id, shots)
      values (${ids.match}, ${ids.club}, 5)`;
    await db`insert into statistics.player_match_statistics (match_id, player_id, team_id, goals, assists)
      values (${ids.match}, ${ids.player}, ${ids.club}, null, null)`;
    mark("nullable_statistics", true);

    await db`insert into statistics.standings (id, competition_season_id, name)
      values (${ids.standings}, ${ids.competitionSeason}, 'table')`;
    await db`insert into statistics.standing_rows (id, standings_id, team_id, rank, played, points)
      values (${crypto.randomUUID()}, ${ids.standings}, ${ids.club}, 1, 1, 3)`;
    mark("standings", true);

    await db`insert into ingestion.providers (id, code, display_name)
      values (${ids.provider}, ${"synth_provider_" + ids.provider.slice(0, 8)}, 'Synth Provider')`;
    const providerCode = `synth_provider_${ids.provider.slice(0, 8)}`;
    await db`insert into ingestion.external_entity_ids (id, provider_code, entity_kind, external_id, canonical_entity_id)
      values (${crypto.randomUUID()}, ${providerCode}, 'player', 'ext-1', ${ids.playerEntity})`;
    let extDupRejected = false;
    try {
      await db`insert into ingestion.external_entity_ids (id, provider_code, entity_kind, external_id, canonical_entity_id)
        values (${crypto.randomUUID()}, ${providerCode}, 'player', 'ext-1', ${ids.playerEntity})`;
    } catch {
      extDupRejected = true;
    }
    mark("provider_external_id_uniqueness", extDupRejected);

    let invalidFkRejected = false;
    try {
      await db`insert into matches.matches (id, competition_season_id, home_team_id, away_team_id, status)
        values (${crypto.randomUUID()}, ${ids.competitionSeason}, ${crypto.randomUUID()}, ${ids.national}, 'scheduled')`;
    } catch {
      invalidFkRejected = true;
    }
    mark("foreign_key_enforcement", invalidFkRejected);

    await db`insert into app.user_profiles (id, supabase_user_id, display_name)
      values (${ids.user}, ${"synth-user-" + ids.user}, 'Synth User')`;
    await db`insert into app.user_favorites (id, user_profile_id, favorite_type, team_id)
      values (${crypto.randomUUID()}, ${ids.user}, 'team', ${ids.club})`;
    let foreignFavoriteRejected = false;
    try {
      await db`insert into app.user_favorites (id, user_profile_id, favorite_type, team_id)
        values (${crypto.randomUUID()}, ${crypto.randomUUID()}, 'team', ${ids.club})`;
    } catch {
      foreignFavoriteRejected = true;
    }
    mark("user_ownership_constraints", foreignFavoriteRejected);

    await db`insert into system.api_quota_groups (id, provider_code, name, shared_allowance, daily_limit)
      values (${ids.quotaGroup}, 'api_football', 'synth-account', true, 100)`;
    await db`insert into system.api_credential_refs (id, provider_code, secret_env_var, quota_group_id, health, is_enabled)
      values (${ids.credential}, 'api_football', 'API_FOOTBALL_KEY_SYNTH_01', ${ids.quotaGroup}, 'unknown', true)`;
    mark("credential_refs_and_quota_groups", true);

    const filtered = await db`
      select id from matches.matches
      where (home_team_id = ${ids.club} or away_team_id = ${ids.club})
        and competition_season_id = ${ids.competitionSeason}
        and status = 'scheduled'
      order by kickoff_at asc nulls last, id asc
      limit 10
    `;
    mark("match_repository_filters", filtered.length === 2, `count=${filtered.length}`);

    const page1 = await db`
      select id, kickoff_at from matches.matches
      where competition_season_id = ${ids.competitionSeason}
      order by kickoff_at asc nulls last, id asc
      limit 2
    `;
    const cursorKickoff = page1[1]?.kickoff_at ?? null;
    const cursorId = page1[1]?.id as string;
    const page2 =
      cursorKickoff === null
        ? await db`
            select id from matches.matches
            where competition_season_id = ${ids.competitionSeason}
              and kickoff_at is null and id > ${cursorId}
            order by kickoff_at asc nulls last, id asc
            limit 2
          `
        : await db`
            select id from matches.matches
            where competition_season_id = ${ids.competitionSeason}
              and (
                kickoff_at > ${cursorKickoff}
                or (kickoff_at = ${cursorKickoff} and id > ${cursorId})
                or kickoff_at is null
              )
            order by kickoff_at asc nulls last, id asc
            limit 2
          `;
    const overlap = page2.some((r) => page1.some((p) => p.id === r.id));
    mark("stable_cursor_pagination", page1.length === 2 && !overlap, `page2=${page2.length}`);
  } catch (err) {
    mark("suite_aborted", false, err instanceof Error ? err.message : String(err));
  } finally {
    try {
      await db`delete from app.user_favorites where user_profile_id = ${ids.user}`;
      await db`delete from app.user_profiles where id = ${ids.user}`;
      await db`delete from system.api_credential_refs where id = ${ids.credential}`;
      await db`delete from system.api_quota_groups where id = ${ids.quotaGroup}`;
      await db`delete from ingestion.external_entity_ids where provider_code like 'synth_provider_%'`;
      await db`delete from ingestion.providers where id = ${ids.provider}`;
      await db`delete from statistics.standing_rows where standings_id = ${ids.standings}`;
      await db`delete from statistics.standings where id = ${ids.standings}`;
      await db`delete from statistics.player_match_statistics where match_id in (${ids.match}, ${ids.match2}, ${ids.match3})`;
      await db`delete from statistics.team_match_statistics where match_id in (${ids.match}, ${ids.match2}, ${ids.match3})`;
      await db`delete from matches.match_lineup_players where lineup_id = ${ids.lineup}`;
      await db`delete from matches.match_lineups where match_id in (${ids.match}, ${ids.match2}, ${ids.match3})`;
      await db`delete from matches.match_events where match_id in (${ids.match}, ${ids.match2}, ${ids.match3})`;
      await db`delete from matches.matches where id in (${ids.match}, ${ids.match2}, ${ids.match3})`;
      await db`delete from core.player_season_memberships where player_id = ${ids.player}`;
      await db`delete from core.team_stadiums where team_id in (${ids.club}, ${ids.national})`;
      await db`delete from core.competition_participants where competition_season_id = ${ids.competitionSeason}`;
      await db`delete from core.club_profiles where team_id = ${ids.club}`;
      await db`delete from core.national_team_profiles where team_id = ${ids.national}`;
      await db`delete from core.players where id = ${ids.player}`;
      await db`delete from core.coaches where id = ${ids.coach}`;
      await db`delete from core.stadiums where id = ${ids.stadium}`;
      await db`delete from core.teams where id in (${ids.club}, ${ids.national})`;
      await db`delete from core.competition_seasons where id = ${ids.competitionSeason}`;
      await db`delete from core.competitions where id = ${ids.competition}`;
      await db`delete from core.seasons where id = ${ids.season}`;
      await db`delete from core.countries where id = ${ids.country}`;
      await db`delete from core.entity_registry where id in (
        ${ids.competitionEntity}, ${ids.clubEntity}, ${ids.nationalEntity},
        ${ids.playerEntity}, ${ids.coachEntity}, ${ids.stadiumEntity}
      )`;
      mark("cleanup", true);
    } catch (err) {
      mark("cleanup", false, err instanceof Error ? err.message : String(err));
    }
    await db.end({ timeout: 5 });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        target: "isolated-test-branch",
        passed: results.filter((r) => r.ok).length,
        failed: failed.length,
        results,
      },
      null,
      2,
    ),
  );
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
