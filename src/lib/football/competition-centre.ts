import { unstable_cache } from "next/cache";
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db/client";
import {
  competitionGroups,
  competitionParticipants,
  competitionSeasons,
  competitions,
  confederations,
  countries,
  entityMedia,
  mediaAssets,
  regions,
  seasons,
  teams,
} from "@/lib/db/schema/core";
import { matchScores, matches } from "@/lib/db/schema/matches";
import { playerMatchStatistics, standingRows, standings } from "@/lib/db/schema/statistics";
import { formatPair, presentMatch, type MatchCard } from "@/lib/football/match-centre";
import { parseMatchday } from "@/lib/football/homepage";
import { storedMediaAsset } from "@/lib/media/delivery";
import type { MediaAssetDto } from "@/lib/media/read-models";
import { deriveLeagueTable, type HistoricalFixture } from "@/lib/statistics/historical";

export const COMPETITION_PAGE_SIZE = 18;
const TABLE_LIMIT = 500;
const SCORING = { win: 3, draw: 1 };

export function isCompetitionSlug(value: string) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80;
}

const PRIMARY_LEAGUES = new Set(["premier-league", "primera-division", "serie-a", "bundesliga", "ligue-1", "campeonato-brasileiro-s-rie-a", "pro-league"]);
const SECONDARY_LEAGUES = new Set(["primeira-liga", "eredivisie", "super-lig", "premiership", "jupiler-pro-league", "austrian-bundesliga"]);

export function directorySection(input: { archived: boolean; type: string; tier: number | null; slug?: string | null }) {
  if (input.archived) return "archived" as const;
  if (input.slug && PRIMARY_LEAGUES.has(input.slug)) return "primary" as const;
  if (input.slug && SECONDARY_LEAGUES.has(input.slug)) return "secondary" as const;
  if (input.type === "continental_club") return "continental" as const;
  if (input.type === "international") return "international" as const;
  if (input.type === "league" && (input.tier ?? 1) > 1) return "secondary" as const;
  return "other" as const;
}

export function roundKind(name: string | null) {
  if (!name) return "other" as const;
  const value = name.toLowerCase();
  if (value.includes("group")) return "group" as const;
  if (value.includes("league_stage") || value.includes("league phase") || value.includes("league stage")) return "league" as const;
  if (/final|semi|quarter|last_16|round of 16|play-?off|third/.test(value)) return "knockout" as const;
  if (value.startsWith("matchday")) return "matchweek" as const;
  return "other" as const;
}

export function isFinalRound(name: string | null) {
  return name?.trim().toLowerCase().replaceAll("_", " ") === "final";
}

export function competitionTabs(input: { type: string; hasStageTable: boolean; hasKnockout: boolean }) {
  const tabs = ["overview"];
  if (input.type === "league" || input.hasStageTable) tabs.push("standings");
  tabs.push("fixtures", "results", "teams", "statistics");
  if (input.type !== "league" || input.hasKnockout) tabs.push("bracket");
  tabs.push("history");
  return tabs;
}

export type SeasonChoice = {
  id: string;
  label: string;
  name: string | null;
  startYear: number;
  isCurrent: boolean;
  matches: number;
  scored: number;
};

export function chooseSeason(rows: SeasonChoice[], requested: string | null) {
  const current = rows.find((row) => row.isCurrent) ?? null;
  const requestedSeason = requested ? rows.find((row) => row.label === requested) ?? null : null;
  const withData = rows.filter((row) => row.scored > 0).sort((left, right) => right.startYear - left.startYear);
  const selected = requestedSeason ?? (current && current.scored > 0 ? current : withData[0] ?? current ?? rows[0] ?? null);
  return {
    selected,
    current,
    requestedMissing: Boolean(requested && !requestedSeason),
    historical: Boolean(selected && current && selected.id !== current.id),
    emptyCurrent: Boolean(current && current.scored === 0),
  };
}

export function recentForm(teamId: string, fixtures: Array<{ kickoffAt: string | null; homeTeamId: string; awayTeamId: string; homeFt: number | null; awayFt: number | null; status: string }>) {
  return fixtures
    .filter((fixture) => fixture.status === "finished" && (fixture.homeTeamId === teamId || fixture.awayTeamId === teamId) && fixture.homeFt != null && fixture.awayFt != null)
    .sort((left, right) => (left.kickoffAt ?? "").localeCompare(right.kickoffAt ?? ""))
    .slice(-5)
    .map((fixture) => {
      const home = fixture.homeTeamId === teamId;
      const goalsFor = home ? fixture.homeFt! : fixture.awayFt!;
      const goalsAgainst = home ? fixture.awayFt! : fixture.homeFt!;
      return goalsFor > goalsAgainst ? "W" : goalsFor < goalsAgainst ? "L" : "D";
    })
    .join("");
}

export function finalOutcome(match: {
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
  winnerId: string | null;
}) {
  if (match.homeFt == null || match.awayFt == null) {
    return { finalists: [match.home, match.away], winner: null as string | null, score: null as string | null, method: "score not stored", penalties: formatPair(match.homePen, match.awayPen) };
  }
  let winner: string | null = null;
  let method = "not established";
  if (match.winnerId === match.homeId || match.winnerId === match.awayId) {
    winner = match.winnerId === match.homeId ? match.home : match.away;
    method = "stored winner";
  } else if (match.homePen != null && match.awayPen != null && match.homePen !== match.awayPen) {
    winner = match.homePen > match.awayPen ? match.home : match.away;
    method = "penalty score";
  } else if (match.homeEt != null && match.awayEt != null && (match.homeEt !== match.homeFt || match.awayEt !== match.awayFt) && match.homeEt !== match.awayEt) {
    winner = match.homeEt > match.awayEt ? match.home : match.away;
    method = "extra-time score";
  } else if (match.homePen == null && match.awayPen == null && match.homeFt !== match.awayFt) {
    winner = match.homeFt > match.awayFt ? match.home : match.away;
    method = "regulation score";
  }
  return { finalists: [match.home, match.away], winner, score: formatPair(match.homeFt, match.awayFt), method, penalties: formatPair(match.homePen, match.awayPen) };
}

export function tieKey(round: string, homeId: string, awayId: string) {
  return `${round}:${[homeId, awayId].sort().join(":")}`;
}

type TableFixture = {
  id: string;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  kickoffAt: string | null;
  roundName: string | null;
  stageId: string | null;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
};

function toHistorical(row: TableFixture, seasonId: string): HistoricalFixture {
  return {
    id: row.id,
    status: row.status === "awarded" ? "awarded" : "finished",
    homeTeamId: row.homeTeamId,
    awayTeamId: row.awayTeamId,
    kickoffAt: row.kickoffAt,
    kickoffPrecision: "exact",
    competitionSeasonId: seasonId,
    roundName: row.roundName,
    stageId: row.stageId,
    homeFt: row.homeFt,
    awayFt: row.awayFt,
    homeEt: row.homeEt,
    awayEt: row.awayEt,
    homePen: row.homePen,
    awayPen: row.awayPen,
  };
}

export function derivedTable(fixtures: TableFixture[], seasonId: string, scope: string, calculatedAt: string) {
  const names = new Map<string, string>();
  for (const fixture of fixtures) {
    names.set(fixture.homeTeamId, fixture.homeName);
    names.set(fixture.awayTeamId, fixture.awayName);
  }
  const table = deriveLeagueTable({ fixtures: fixtures.map((row) => toHistorical(row, seasonId)), points: SCORING, calculatedAt, scope });
  return {
    official: false as const,
    partial: fixtures.length >= TABLE_LIMIT,
    missing: table.rows[0]?.coverage.missingEvidence ?? 0,
    excluded: table.rows[0]?.coverage.excludedFixtures ?? fixtures.length,
    rows: table.rows.map((row, index) => ({
      position: index + 1,
      teamId: row.teamId,
      team: names.get(row.teamId) ?? "Unknown team",
      played: row.played,
      won: row.wins,
      drawn: row.draws,
      lost: row.losses,
      goalsFor: row.goalsFor,
      goalsAgainst: row.goalsAgainst,
      goalDifference: row.goalDifference,
      points: row.points,
      form: recentForm(row.teamId, fixtures),
    })),
  };
}

const SECTION_LABEL = {
  featured: "Featured",
  primary: "Primary domestic leagues",
  secondary: "Secondary domestic leagues",
  continental: "Continental club competitions",
  international: "International tournaments",
  archived: "Archived",
  other: "Other competitions",
} as const;

async function loadDirectory() {
  const db = getDb();
  const rows = await db
    .select({
      id: competitions.id,
      slug: competitions.slug,
      name: competitions.name,
      type: competitions.competitionType,
      format: competitions.format,
      tier: competitions.tier,
      featured: competitions.isFeatured,
      archived: competitions.isArchived,
      country: countries.name,
      countryId: countries.id,
      region: regions.name,
      regionId: regions.id,
      confederation: confederations.name,
      seasons: sql<number>`count(distinct ${competitionSeasons.id})::int`,
      finished: sql<number>`count(${matches.id}) filter (where ${matches.status} = 'finished')::int`,
    })
    .from(competitions)
    .leftJoin(countries, eq(countries.id, competitions.countryId))
    .leftJoin(regions, eq(regions.id, countries.regionId))
    .leftJoin(confederations, eq(confederations.id, competitions.confederationId))
    .leftJoin(competitionSeasons, eq(competitionSeasons.competitionId, competitions.id))
    .leftJoin(matches, eq(matches.competitionSeasonId, competitionSeasons.id))
    .groupBy(competitions.id, countries.id, countries.name, regions.id, regions.name, confederations.name)
    .orderBy(asc(competitions.name));
  return rows.map((row) => ({
    ...row,
    seasons: Number(row.seasons),
    finished: Number(row.finished),
    section: directorySection(row),
  }));
}

const cachedDirectory = unstable_cache(loadDirectory, ["competition-directory-2"], { revalidate: 120 });

export async function loadCompetitionDirectory(input: { q: string | null; type: string | null; countryId: string | null; regionId: string | null }) {
  const rows = await cachedDirectory();
  const q = input.q?.trim().toLowerCase() ?? "";
  const filtered = rows.filter((row) => {
    if (q && !row.name.toLowerCase().includes(q) && !row.slug.includes(q)) return false;
    if (input.type && row.type !== input.type) return false;
    if (input.countryId && row.countryId !== input.countryId) return false;
    if (input.regionId && row.regionId !== input.regionId) return false;
    return true;
  });
  const countries = [...new Map(rows.filter((row) => row.countryId && row.country).map((row) => [row.countryId, { id: row.countryId!, name: row.country! }])).values()];
  const regions = [...new Map(rows.filter((row) => row.regionId && row.region).map((row) => [row.regionId, { id: row.regionId!, name: row.region! }])).values()];
  const featured = filtered.filter((row) => row.featured && !row.archived && row.section !== "primary" && row.section !== "secondary");
  const order = ["primary", "secondary", "continental", "international", "other", "archived"] as const;
  const sections = order
    .map((id) => ({ id, label: SECTION_LABEL[id], rows: filtered.filter((row) => row.section === id) }))
    .filter((section) => section.rows.length > 0);
  return { featured, sections, countries, regions, total: filtered.length, stored: rows.length };
}

export async function loadCompetitionHeader(slug: string) {
  if (!isCompetitionSlug(slug)) return null;
  const db = getDb();
  const [competition] = await db
    .select({
      id: competitions.id,
      slug: competitions.slug,
      name: competitions.name,
      type: competitions.competitionType,
      format: competitions.format,
      archived: competitions.isArchived,
      updatedAt: competitions.updatedAt,
      country: countries.name,
      region: regions.name,
      confederation: confederations.name,
    })
    .from(competitions)
    .leftJoin(countries, eq(countries.id, competitions.countryId))
    .leftJoin(regions, eq(regions.id, countries.regionId))
    .leftJoin(confederations, eq(confederations.id, competitions.confederationId))
    .where(eq(competitions.slug, slug))
    .limit(1);
  if (!competition) return null;
  const seasonRows = await db
    .select({
      id: competitionSeasons.id,
      label: seasons.label,
      name: competitionSeasons.name,
      startYear: seasons.startYear,
      isCurrent: competitionSeasons.isCurrent,
      matches: sql<number>`count(${matches.id})::int`,
      scored: sql<number>`count(${matches.id}) filter (where ${matches.status} = 'finished' and ${matchScores.homeScoreFt} is not null and ${matchScores.awayScoreFt} is not null)::int`,
    })
    .from(competitionSeasons)
    .innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId))
    .leftJoin(matches, eq(matches.competitionSeasonId, competitionSeasons.id))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(eq(competitionSeasons.competitionId, competition.id))
    .groupBy(competitionSeasons.id, seasons.label, seasons.startYear)
    .orderBy(desc(seasons.startYear));
  const rounds = await db
    .select({ name: matches.roundName })
    .from(matches)
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .where(eq(competitionSeasons.competitionId, competition.id))
    .groupBy(matches.roundName);
  const kinds = rounds.map((row) => roundKind(row.name));
  return {
    competition: { ...competition, updatedAt: competition.updatedAt.toISOString() },
    seasons: seasonRows.map((row) => ({ ...row, startYear: Number(row.startYear), matches: Number(row.matches), scored: Number(row.scored) })),
    hasStageTable: kinds.includes("group") || kinds.includes("league"),
    hasKnockout: kinds.includes("knockout"),
  };
}

async function seasonFixtures(seasonId: string) {
  const db = getDb();
  const home = alias(teams, "table_home");
  const away = alias(teams, "table_away");
  const rows = await db
    .select({
      id: matches.id,
      status: matches.status,
      homeTeamId: matches.homeTeamId,
      awayTeamId: matches.awayTeamId,
      homeName: home.name,
      awayName: away.name,
      kickoffAt: matches.kickoffAt,
      roundName: matches.roundName,
      stageId: matches.stageId,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
      homeEt: matchScores.homeScoreEt,
      awayEt: matchScores.awayScoreEt,
      homePen: matchScores.homeScorePen,
      awayPen: matchScores.awayScorePen,
    })
    .from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(eq(matches.competitionSeasonId, seasonId))
    .orderBy(desc(matches.kickoffAt))
    .limit(TABLE_LIMIT);
  return rows.map((row) => ({ ...row, kickoffAt: row.kickoffAt?.toISOString() ?? null }));
}

export async function loadSeasonTables(seasonId: string, type: string, calculatedAt: string) {
  const db = getDb();
  const [official, fixtures, groups] = await Promise.all([
    db.select({
      teamId: standingRows.teamId,
      team: teams.name,
      position: standingRows.rank,
      played: standingRows.played,
      won: standingRows.won,
      drawn: standingRows.drawn,
      lost: standingRows.lost,
      goalsFor: standingRows.goalsFor,
      goalsAgainst: standingRows.goalsAgainst,
      goalDifference: standingRows.goalDifference,
      points: standingRows.points,
      deduction: standingRows.pointsDeduction,
      form: standingRows.form,
      scope: standings.scope,
      tableName: standings.name,
      updatedAt: standings.updatedAt,
    }).from(standings).innerJoin(standingRows, eq(standingRows.standingsId, standings.id)).innerJoin(teams, eq(teams.id, standingRows.teamId)).where(eq(standings.competitionSeasonId, seasonId)).orderBy(asc(standings.name), asc(standingRows.rank)),
    seasonFixtures(seasonId),
    db.select({ teamId: competitionParticipants.teamId, group: competitionGroups.name }).from(competitionParticipants).leftJoin(competitionGroups, eq(competitionGroups.id, competitionParticipants.groupId)).where(eq(competitionParticipants.competitionSeasonId, seasonId)),
  ]);
  if (official.length > 0) {
    const grouped = new Map<string, typeof official>();
    for (const row of official) {
      const name = row.tableName && row.tableName !== "Official" ? row.tableName : row.scope === "overall" ? "Official" : row.scope;
      grouped.set(name, [...(grouped.get(name) ?? []), row]);
    }
    return {
      source: "official" as const,
      partial: false,
      updatedAt: official.reduce<string | null>((latest, row) => {
        const value = row.updatedAt ? new Date(row.updatedAt).toISOString() : null;
        return value && (!latest || value > latest) ? value : latest;
      }, null),
      tables: [...grouped.entries()].map(([name, rows]) => ({ name, partial: false, missing: 0, rows: rows.map((row) => ({ ...row, position: row.position ?? 0, form: row.form ?? "" })) })),
    };
  }
  const finished = fixtures.filter((row) => row.status === "finished");
  const tables: Array<{ name: string; rows: ReturnType<typeof derivedTable>["rows"]; partial: boolean; missing: number }> = [];
  const grouped = new Map<string, Set<string>>();
  for (const row of groups) {
    if (!row.group) continue;
    const set = grouped.get(row.group) ?? new Set<string>();
    set.add(row.teamId);
    grouped.set(row.group, set);
  }
  const groupFixtures = finished.filter((row) => roundKind(row.roundName) === "group");
  if (grouped.size > 1) {
    for (const [name, members] of [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))) {
      const used = groupFixtures.filter((row) => members.has(row.homeTeamId) && members.has(row.awayTeamId));
      const table = derivedTable(used, seasonId, name, calculatedAt);
      if (table.rows.length > 0) tables.push({ name, ...table });
    }
  } else if (groupFixtures.length > 0) {
    const byRound = new Map<string, TableFixture[]>();
    for (const row of groupFixtures) {
      const key = row.roundName && row.roundName.toLowerCase() !== "group_stage" ? row.roundName : "Group stage";
      byRound.set(key, [...(byRound.get(key) ?? []), row]);
    }
    if (byRound.size === 1 && byRound.has("Group stage")) {
      const table = derivedTable(groupFixtures, seasonId, "Group stage", calculatedAt);
      if (table.rows.length > 0) tables.push({ name: "Group stage", ...table });
    } else {
      for (const [name, used] of byRound) {
        const table = derivedTable(used, seasonId, name, calculatedAt);
        if (table.rows.length > 0) tables.push({ name, ...table });
      }
    }
  }
  const leagueFixtures = finished.filter((row) => type === "league" ? roundKind(row.roundName) !== "knockout" : roundKind(row.roundName) === "league");
  if (type === "league" || leagueFixtures.length > 0) {
    const table = derivedTable(leagueFixtures, seasonId, type === "league" ? "Season" : "League stage", calculatedAt);
    if (table.rows.length > 0) tables.unshift({ name: type === "league" ? "Season" : "League stage", ...table });
  }
  return { source: "derived" as const, partial: fixtures.length >= TABLE_LIMIT, tables };
}

export async function loadSeasonMatches(input: { seasonId: string; round: string | null; day: string | null; mode: "fixtures" | "results"; page: number; now: Date }) {
  const db = getDb();
  const home = alias(teams, "fixture_home");
  const away = alias(teams, "fixture_away");
  const filters = [eq(matches.competitionSeasonId, input.seasonId)];
  if (input.round) filters.push(eq(matches.roundName, input.round));
  const day = parseMatchday(input.day);
  if (day) {
    const start = new Date(`${day}T00:00:00.000Z`);
    filters.push(gte(matches.kickoffAt, start));
    filters.push(lt(matches.kickoffAt, new Date(start.getTime() + 86_400_000)));
  }
  if (input.mode === "results") filters.push(eq(matches.status, "finished"));
  if (input.mode === "fixtures") filters.push(sql`(${matches.status} = 'live' or (${matches.status} = 'scheduled' and ${matches.kickoffAt} >= ${input.now}))`);
  const rows = await db
    .select({
      id: matches.id,
      competition: competitions.name,
      competitionId: competitions.id,
      home: home.name,
      away: away.name,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      roundName: matches.roundName,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
      homeEt: matchScores.homeScoreEt,
      awayEt: matchScores.awayScoreEt,
      homePen: matchScores.homeScorePen,
      awayPen: matchScores.awayScorePen,
    })
    .from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(and(...filters))
    .orderBy(input.mode === "fixtures" ? asc(matches.kickoffAt) : desc(matches.kickoffAt), asc(matches.id))
    .limit(COMPETITION_PAGE_SIZE + 1)
    .offset(Math.max(0, input.page - 1) * COMPETITION_PAGE_SIZE);
  const rounds = await db.select({ name: matches.roundName }).from(matches).where(eq(matches.competitionSeasonId, input.seasonId)).groupBy(matches.roundName).orderBy(asc(matches.roundName));
  const pageRows = rows.slice(0, COMPETITION_PAGE_SIZE);
  return {
    matches: pageRows.map((row) => ({
      ...presentMatch({ ...row, now: input.now }),
      scoreDetail: formatPair(row.homePen, row.awayPen) ? `Penalties ${formatPair(row.homePen, row.awayPen)}` : formatPair(row.homeEt, row.awayEt) && formatPair(row.homeEt, row.awayEt) !== formatPair(row.homeFt, row.awayFt) ? `After extra time ${formatPair(row.homeEt, row.awayEt)}` : null,
      round: row.roundName,
    })),
    hasNext: rows.length > COMPETITION_PAGE_SIZE,
    rounds: rounds.map((row) => row.name).filter((name): name is string => Boolean(name)),
    day,
  };
}

export async function loadSeasonTeams(seasonId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      kind: teams.teamKind,
      group: competitionGroups.name,
      entityId: teams.entityId,
      assetId: mediaAssets.id,
      license: mediaAssets.license,
      attribution: mediaAssets.attribution,
      contentHash: mediaAssets.contentHash,
      mimeType: mediaAssets.mimeType,
      width: mediaAssets.width,
      height: mediaAssets.height,
      verifiedAt: mediaAssets.verifiedAt,
    })
    .from(competitionParticipants)
    .innerJoin(teams, eq(teams.id, competitionParticipants.teamId))
    .leftJoin(competitionGroups, eq(competitionGroups.id, competitionParticipants.groupId))
    .leftJoin(entityMedia, and(eq(entityMedia.entityId, teams.entityId), sql`${entityMedia.role} = case when ${teams.teamKind} = 'national' then 'emblem' else 'crest' end`))
    .leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId))
    .where(eq(competitionParticipants.competitionSeasonId, seasonId))
    .orderBy(asc(competitionGroups.name), asc(teams.name));
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true))).map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    group: row.group,
    asset: storedMediaAsset({
      entityId: row.entityId,
      assetId: row.assetId,
      assetType: row.kind === "national" ? "national_emblem" : "club_crest",
      license: row.license,
      attribution: row.attribution,
      contentHash: row.contentHash,
      mimeType: row.mimeType,
      width: row.width,
      height: row.height,
      verifiedAt: row.verifiedAt,
    }),
  }));
}

export async function loadSeasonStats(seasonId: string, type: string, calculatedAt: string) {
  const db = getDb();
  const [totals] = await db
    .select({
      matches: sql<number>`count(${matches.id})::int`,
      finished: sql<number>`count(${matches.id}) filter (where ${matches.status} = 'finished')::int`,
      scored: sql<number>`count(${matches.id}) filter (where ${matchScores.homeScoreFt} is not null and ${matchScores.awayScoreFt} is not null)::int`,
      goals: sql<number | null>`sum(${matchScores.homeScoreFt} + ${matchScores.awayScoreFt}) filter (where ${matchScores.homeScoreFt} is not null and ${matchScores.awayScoreFt} is not null)::int`,
      draws: sql<number>`count(${matches.id}) filter (where ${matchScores.homeScoreFt} is not null and ${matchScores.homeScoreFt} = ${matchScores.awayScoreFt})::int`,
      updatedAt: sql<Date | null>`max(${matches.updatedAt})`,
    })
    .from(matches)
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(eq(matches.competitionSeasonId, seasonId));
  const [scorers] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(playerMatchStatistics)
    .innerJoin(matches, eq(matches.id, playerMatchStatistics.matchId))
    .where(eq(matches.competitionSeasonId, seasonId));
  const scored = Number(totals?.scored ?? 0);
  const goals = totals?.goals == null ? null : Number(totals.goals);
  const table = type === "league" ? await loadSeasonTables(seasonId, type, calculatedAt) : null;
  return {
    matches: Number(totals?.matches ?? 0),
    finished: Number(totals?.finished ?? 0),
    scored,
    goals,
    goalsPerMatch: goals != null && scored > 0 ? Math.round((goals / scored) * 100) / 100 : null,
    draws: scored > 0 ? Number(totals?.draws ?? 0) : null,
    decisive: scored > 0 ? scored - Number(totals?.draws ?? 0) : null,
    updatedAt: totals?.updatedAt ? new Date(totals.updatedAt).toISOString() : null,
    scorers: Number(scorers?.n ?? 0),
    leaders: table?.tables[0]?.rows.slice(0, 5) ?? [],
    derived: table?.source === "derived",
  };
}

export async function loadSeasonBracket(seasonId: string, now: Date) {
  const db = getDb();
  const home = alias(teams, "bracket_home");
  const away = alias(teams, "bracket_away");
  const rows = await db
    .select({
      id: matches.id,
      competition: competitions.name,
      competitionId: competitions.id,
      homeId: home.id,
      awayId: away.id,
      home: home.name,
      away: away.name,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      roundName: matches.roundName,
      stageId: matches.stageId,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
      homeEt: matchScores.homeScoreEt,
      awayEt: matchScores.awayScoreEt,
      homePen: matchScores.homeScorePen,
      awayPen: matchScores.awayScorePen,
    })
    .from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(eq(matches.competitionSeasonId, seasonId))
    .orderBy(asc(matches.kickoffAt))
    .limit(240);
  const linked = rows.some((row) => row.stageId);
  const knockout = rows.filter((row) => roundKind(row.roundName) === "knockout");
  const groups = new Map<string, typeof knockout>();
  for (const row of knockout) {
    const key = row.roundName ?? "Round not stored";
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const rounds = [...groups.entries()].map(([name, items]) => {
    const used = new Set<string>();
    const ties: Array<{ id: string; matches: MatchCard[]; aggregate: string | null }> = [];
    for (const item of items) {
      const key = tieKey(name, item.homeId, item.awayId);
      if (used.has(item.id)) continue;
      const pair = items.filter((candidate) => tieKey(name, candidate.homeId, candidate.awayId) === key);
      pair.forEach((candidate) => used.add(candidate.id));
      let aggregate: string | null = null;
      if (pair.length === 2 && pair.every((candidate) => candidate.homeFt != null && candidate.awayFt != null)) {
        const goals = new Map<string, number>();
        for (const candidate of pair) {
          goals.set(candidate.homeId, (goals.get(candidate.homeId) ?? 0) + candidate.homeFt!);
          goals.set(candidate.awayId, (goals.get(candidate.awayId) ?? 0) + candidate.awayFt!);
        }
        const [first, second] = [...goals.entries()];
        aggregate = first && second ? `${first[1]}–${second[1]}` : null;
      }
      ties.push({
        id: key,
        matches: pair.map((candidate) => presentMatch({ ...candidate, now })),
        aggregate: pair.length === 2 ? aggregate : null,
      });
    }
    return { name, ties };
  });
  return { linked, rounds, empty: knockout.length === 0 };
}

export async function loadCompetitionHistory(competitionId: string) {
  const db = getDb();
  const home = alias(teams, "final_home");
  const away = alias(teams, "final_away");
  const [seasonRows, finals] = await Promise.all([
    db.select({
      id: competitionSeasons.id,
      label: seasons.label,
      name: competitionSeasons.name,
      isCurrent: competitionSeasons.isCurrent,
      matches: sql<number>`count(${matches.id})::int`,
      scored: sql<number>`count(${matches.id}) filter (where ${matches.status} = 'finished' and ${matchScores.homeScoreFt} is not null)::int`,
    }).from(competitionSeasons).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).leftJoin(matches, eq(matches.competitionSeasonId, competitionSeasons.id)).leftJoin(matchScores, eq(matchScores.matchId, matches.id)).where(eq(competitionSeasons.competitionId, competitionId)).groupBy(competitionSeasons.id, seasons.label, seasons.startYear).orderBy(desc(seasons.startYear)),
    db.select({
      seasonId: matches.competitionSeasonId,
      home: home.name,
      away: away.name,
      homeId: home.id,
      awayId: away.id,
      roundName: matches.roundName,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
      homeEt: matchScores.homeScoreEt,
      awayEt: matchScores.awayScoreEt,
      homePen: matchScores.homeScorePen,
      awayPen: matchScores.awayScorePen,
      winnerId: matchScores.winnerTeamId,
    }).from(matches).innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId)).innerJoin(home, eq(home.id, matches.homeTeamId)).innerJoin(away, eq(away.id, matches.awayTeamId)).leftJoin(matchScores, eq(matchScores.matchId, matches.id)).where(and(eq(competitionSeasons.competitionId, competitionId), eq(matches.status, "finished"))),
  ]);
  const bySeason = new Map<string, typeof finals>();
  for (const row of finals) {
    if (!isFinalRound(row.roundName)) continue;
    bySeason.set(row.seasonId, [...(bySeason.get(row.seasonId) ?? []), row]);
  }
  return seasonRows.map((row) => {
    const finalMatches = bySeason.get(row.id) ?? [];
    const outcome = finalMatches.length === 1 ? finalOutcome(finalMatches[0]!) : null;
    return {
      id: row.id,
      label: row.label,
      name: row.name,
      isCurrent: row.isCurrent,
      matches: Number(row.matches),
      scored: Number(row.scored),
      final: outcome,
      finalNote: finalMatches.length > 1 ? "More than one final is stored, so no single winner is shown." : null,
    };
  });
}

export async function loadSeasonOverview(seasonId: string, now: Date) {
  const db = getDb();
  const [counts] = await db.select({
    upcoming: sql<number>`count(*) filter (where ${matches.status} = 'scheduled' and ${matches.kickoffAt} >= ${now})::int`,
    pastScheduled: sql<number>`count(*) filter (where ${matches.status} = 'scheduled' and ${matches.kickoffAt} < ${now})::int`,
    live: sql<number>`count(*) filter (where ${matches.status} = 'live')::int`,
    updatedAt: sql<Date | null>`max(${matches.updatedAt})`,
  }).from(matches).where(eq(matches.competitionSeasonId, seasonId));
  const recent = await loadSeasonMatches({ seasonId, round: null, day: null, mode: "results", page: 1, now });
  return {
    upcoming: Number(counts?.upcoming ?? 0),
    pastScheduled: Number(counts?.pastScheduled ?? 0),
    live: Number(counts?.live ?? 0),
    updatedAt: counts?.updatedAt ? new Date(counts.updatedAt).toISOString() : null,
    recent: recent.matches.slice(0, 6),
  };
}

export type { MediaAssetDto };
