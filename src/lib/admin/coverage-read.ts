import { neon } from "@neondatabase/serverless";
import { getPooledDatabaseUrl } from "@/lib/db/urls";
import { coverageFilters, coverageRows, type CoverageRow } from "@/lib/admin/coverage";

const TTL = 60_000;
let cache: { at: number; key: string; value: CoverageReport } | null = null;

export type CoverageReport = {
  rows: CoverageRow[];
  firstKickoff: string | null;
  lastKickoff: string | null;
  mappings: { provider: string; count: number }[];
  relations: { schema: string; name: string; bytes: number }[];
  mediaBytes: number | null;
  filters: ReturnType<typeof coverageFilters>;
};

export async function loadCoverage(query: Record<string, string | undefined>): Promise<CoverageReport> {
  const filters = coverageFilters(query);
  const key = JSON.stringify(filters);
  if (cache && cache.key === key && Date.now() - cache.at < TTL) return cache.value;
  const sql = neon(getPooledDatabaseUrl());
  const slug = filters.competition;
  const country = filters.country;
  const season = filters.season;
  const rows = await sql`
    select
      (select count(*)::int from core.countries) as countries,
      (select count(*)::int from core.regions) as regions,
      (select count(*)::int from core.competitions where is_archived = false) as competitions,
      (select count(*)::int from core.seasons) as seasons,
      (select count(*)::int from core.teams t left join core.countries c on c.id = t.country_id
        where t.team_kind = 'club' and t.is_archived = false and (${country}::text is null or c.iso2 = ${country})) as clubs,
      (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false) as nations,
      (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false and country_id is not null) as nations_with_country,
      (select count(*)::int from core.players where is_archived = false) as players,
      (select count(*)::int from core.coaches where is_archived = false) as coaches,
      (select count(*)::int from core.stadiums where is_archived = false) as stadiums,
      (select count(*)::int from matches.matches m
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.competitions comp on comp.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        where (${slug}::text is null or comp.slug = ${slug})
          and (${season}::text is null or s.label = ${season})) as matches,
      (select count(*)::int from matches.matches m
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.competitions comp on comp.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        where cs.is_current and (${slug}::text is null or comp.slug = ${slug})
          and (${season}::text is null or s.label = ${season})) as current_matches,
      (select count(*)::int from matches.matches where status = 'live') as live,
      (select count(*)::int from matches.matches m
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.competitions comp on comp.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        where m.status = 'finished' and (${slug}::text is null or comp.slug = ${slug})
          and (${season}::text is null or s.label = ${season})) as finished,
      (select count(*)::int from matches.matches m
        join matches.match_scores sc on sc.match_id = m.id
        join core.competition_seasons cs on cs.id = m.competition_season_id
        join core.competitions comp on comp.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        where m.status = 'finished' and sc.home_score_ft is not null and sc.away_score_ft is not null
          and (${slug}::text is null or comp.slug = ${slug})
          and (${season}::text is null or s.label = ${season})) as finished_scored,
      (select count(*)::int from matches.match_events) as events,
      (select count(*)::int from matches.match_lineups) as lineups,
      (select count(*)::int from statistics.standings st
        join core.competition_seasons cs on cs.id = st.competition_season_id
        join core.competitions comp on comp.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        where (${slug}::text is null or comp.slug = ${slug})
          and (${season}::text is null or s.label = ${season})) as standings,
      (select count(*)::int from statistics.player_season_statistics) as player_stats,
      (select count(*)::int from statistics.coach_season_statistics) as coach_stats,
      (select count(*)::int from history.transfers) as transfers,
      (select count(*)::int from history.awards) as awards,
      (select count(*)::int from history.trophies) as trophies,
      (select count(*)::int from history.historical_milestones) as milestones,
      (select count(*)::int from history.rivalries) as rivalries,
      (select count(*)::int from core.media_assets) as media,
      (select coalesce(sum(byte_size), 0)::bigint from core.media_assets) as media_bytes,
      (select min(kickoff_at)::text from matches.matches) as first_kickoff,
      (select max(kickoff_at)::text from matches.matches) as last_kickoff,
      to_regclass('history.news_articles')::text as news
  ` as Record<string, unknown>[];
  const row = rows[0] ?? {};
  const newsCount = row.news
    ? Number((await sql`select count(*)::int as n from history.news_articles` as { n: number }[])[0]?.n ?? 0)
    : null;
  const num = (key: string) => {
    const value = Number(row[key]);
    return Number.isFinite(value) ? value : null;
  };
  const mappings = await sql`
    select provider_code as provider, count(*)::int as count
    from ingestion.external_entity_ids
    group by provider_code
    order by provider_code
    limit 20
  ` as { provider: string; count: number }[];
  const relations = await sql`
    select n.nspname as schema, c.relname as name, pg_total_relation_size(c.oid)::bigint as bytes
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('core', 'matches', 'statistics', 'history', 'ingestion')
      and c.relkind = 'r'
    order by pg_total_relation_size(c.oid) desc
    limit 8
  ` as { schema: string; name: string; bytes: string }[];
  const value: CoverageReport = {
    rows: coverageRows({
      countries: num("countries"),
      regions: num("regions"),
      competitions: num("competitions"),
      seasons: num("seasons"),
      clubs: num("clubs"),
      nations: num("nations"),
      nationsWithCountry: num("nations_with_country"),
      players: num("players"),
      coaches: num("coaches"),
      stadiums: num("stadiums"),
      matches: num("matches"),
      currentMatches: num("current_matches"),
      live: num("live"),
      finished: num("finished"),
      finishedScored: num("finished_scored"),
      events: num("events"),
      lineups: num("lineups"),
      standings: num("standings"),
      playerStats: num("player_stats"),
      coachStats: num("coach_stats"),
      transfers: num("transfers"),
      awards: num("awards"),
      trophies: num("trophies"),
      milestones: num("milestones"),
      rivalries: num("rivalries"),
      media: num("media"),
      newsTable: Boolean(row.news),
      newsCount,
    }).filter((item) => {
      const entityRows: Record<string, string[]> = {
        club: ["clubs"],
        national: ["national_teams", "nations_country"],
        player: ["players"],
        coach: ["coaches"],
        stadium: ["stadiums"],
        competition: ["competitions"],
      };
      return (!filters.dataset || item.id === filters.dataset) && (!filters.entity || entityRows[filters.entity]?.includes(item.id));
    }),
    firstKickoff: typeof row.first_kickoff === "string" ? row.first_kickoff : null,
    lastKickoff: typeof row.last_kickoff === "string" ? row.last_kickoff : null,
    mappings: mappings.map((item) => ({ provider: item.provider, count: Number(item.count) })),
    relations: relations.map((item) => ({ schema: item.schema, name: item.name, bytes: Number(item.bytes) })),
    mediaBytes: num("media_bytes"),
    filters,
  };
  cache = { at: Date.now(), key, value };
  return value;
}
