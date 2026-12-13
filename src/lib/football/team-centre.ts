import { and, asc, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db/client";
import {
  clubProfiles,
  coachAppointments,
  coaches,
  competitionParticipants,
  competitionSeasons,
  competitions,
  confederations,
  countries,
  entityMedia,
  mediaAssets,
  nationalTeamProfiles,
  playerNationalities,
  playerPositions,
  playerSeasonMemberships,
  players,
  seasons,
  stadiums,
  teams,
} from "@/lib/db/schema/core";
import { matchScores, matches } from "@/lib/db/schema/matches";
import { transfers } from "@/lib/db/schema/history";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { formatPair, isMatchId, presentMatch } from "@/lib/football/match-centre";
import { recentForm } from "@/lib/football/competition-centre";
import { storedMediaAsset } from "@/lib/media/delivery";

export const TEAM_PAGE_SIZE = 24;
export const isTeamSlug = isCompetitionSlug;

export function positionGroup(code: string | null) {
  const value = code?.toLowerCase() ?? "";
  if (value.includes("goal")) return "Goalkeepers" as const;
  if (value.includes("def") || value.includes("back")) return "Defenders" as const;
  if (value.includes("mid")) return "Midfielders" as const;
  if (value.includes("attack") || value.includes("forward") || value.includes("wing") || value.includes("offence")) return "Forwards" as const;
  return "Unknown positions" as const;
}

export function ageFromDob(dob: string | null, now: Date) {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const born = new Date(`${dob}T00:00:00.000Z`);
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const month = now.getUTCMonth() - born.getUTCMonth();
  if (month < 0 || (month === 0 && now.getUTCDate() < born.getUTCDate())) age -= 1;
  return age >= 0 && age < 100 ? age : null;
}

export function appointmentState(rows: Array<{ endDate: string | null }>) {
  const open = rows.filter((row) => !row.endDate).length;
  if (open > 1) return "overlapping" as const;
  if (open === 1) return "open" as const;
  return "historical" as const;
}

const PRIMARY = ["premier-league", "primera-division", "serie-a", "bundesliga", "ligue-1", "campeonato-brasileiro-s-rie-a", "pro-league"];

function asset(row: { entityId: string; assetId: string | null; license: string | null; attribution: string | null; contentHash: string | null; mimeType: string | null; width: number | null; height: number | null; verifiedAt: Date | null }, kind: "club_crest" | "national_emblem" | "player_photo" | "country_flag") {
  return storedMediaAsset({ ...row, assetType: kind });
}

export async function loadClubDirectory(input: { q: string | null; countryId: string | null; competitionId: string | null; page: number }) {
  const db = getDb();
  const filters = [eq(teams.teamKind, "club"), eq(teams.isArchived, false)];
  if (input.q) filters.push(ilike(teams.name, `%${input.q.slice(0, 80).replace(/[%_]/g, "")}%`));
  if (input.countryId && isMatchId(input.countryId)) filters.push(eq(teams.countryId, input.countryId));
  if (input.competitionId && isMatchId(input.competitionId)) {
    filters.push(sql`exists (select 1 from core.competition_participants p join core.competition_seasons cs on cs.id = p.competition_season_id where p.team_id = ${teams.id} and cs.competition_id = ${input.competitionId})`);
  }
  const where = and(...filters);
  const [rows, total, countryRows, competitionRows, featured] = await Promise.all([
    db.select({ id: teams.id, slug: teams.slug, name: teams.name, country: countries.name }).from(teams).leftJoin(countries, eq(countries.id, teams.countryId)).where(where).orderBy(asc(teams.name)).limit(TEAM_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * TEAM_PAGE_SIZE),
    db.select({ n: count() }).from(teams).where(where),
    db.select({ id: countries.id, name: countries.name }).from(teams).innerJoin(countries, eq(countries.id, teams.countryId)).where(and(eq(teams.teamKind, "club"), eq(teams.isArchived, false))).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ id: competitions.id, name: competitions.name }).from(competitions).where(eq(competitions.isArchived, false)).orderBy(asc(competitions.name)).limit(20),
    db.select({ id: teams.id, slug: teams.slug, name: teams.name, country: countries.name }).from(competitionParticipants).innerJoin(teams, eq(teams.id, competitionParticipants.teamId)).innerJoin(competitionSeasons, eq(competitionSeasons.id, competitionParticipants.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).leftJoin(countries, eq(countries.id, teams.countryId)).where(and(eq(teams.teamKind, "club"), sql`${competitions.slug} in (${sql.join(PRIMARY.map((slug) => sql`${slug}`), sql`, `)})`)).groupBy(teams.id, teams.slug, teams.name, countries.name).orderBy(asc(teams.name)).limit(8),
  ]);
  return {
    clubs: rows.slice(0, TEAM_PAGE_SIZE),
    hasNext: rows.length > TEAM_PAGE_SIZE,
    total: Number(total[0]?.n ?? 0),
    countries: countryRows,
    competitions: competitionRows,
    featured,
  };
}

export async function loadNationalDirectory(input: { q: string | null; page: number; confederationId?: string | null; competitionId?: string | null }) {
  const db = getDb();
  const filters = [eq(teams.teamKind, "national"), eq(teams.isArchived, false)];
  if (input.q) filters.push(ilike(teams.name, `%${input.q.slice(0, 80).replace(/[%_]/g, "")}%`));
  if (input.confederationId && isMatchId(input.confederationId)) filters.push(eq(teams.confederationId, input.confederationId));
  if (input.competitionId && isMatchId(input.competitionId)) filters.push(sql`exists (select 1 from core.competition_participants p join core.competition_seasons cs on cs.id = p.competition_season_id where p.team_id = ${teams.id} and cs.competition_id = ${input.competitionId})`);
  const where = and(...filters);
  const [rows, total, confederationRows, tournamentRows] = await Promise.all([
    db.select({
      id: teams.id, slug: teams.slug, name: teams.name, country: countries.name, association: nationalTeamProfiles.associationName, fifa: nationalTeamProfiles.fifaCode, confederation: confederations.name,
      entityId: teams.entityId, assetId: mediaAssets.id, license: mediaAssets.license, attribution: mediaAssets.attribution, contentHash: mediaAssets.contentHash, mimeType: mediaAssets.mimeType, width: mediaAssets.width, height: mediaAssets.height, verifiedAt: mediaAssets.verifiedAt,
    }).from(teams).leftJoin(countries, eq(countries.id, teams.countryId)).leftJoin(confederations, eq(confederations.id, teams.confederationId)).leftJoin(nationalTeamProfiles, eq(nationalTeamProfiles.teamId, teams.id)).leftJoin(entityMedia, and(eq(entityMedia.entityId, teams.entityId), eq(entityMedia.role, "emblem"))).leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(where).orderBy(asc(teams.name)).limit(TEAM_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * TEAM_PAGE_SIZE),
    db.select({ n: count() }).from(teams).where(where),
    db.select({ id: confederations.id, name: confederations.name }).from(teams).innerJoin(confederations, eq(confederations.id, teams.confederationId)).where(and(eq(teams.teamKind, "national"), eq(teams.isArchived, false))).groupBy(confederations.id, confederations.name).orderBy(asc(confederations.name)),
    db.select({ id: competitions.id, name: competitions.name }).from(competitions).innerJoin(competitionSeasons, eq(competitionSeasons.competitionId, competitions.id)).innerJoin(competitionParticipants, eq(competitionParticipants.competitionSeasonId, competitionSeasons.id)).innerJoin(teams, eq(teams.id, competitionParticipants.teamId)).where(and(eq(teams.teamKind, "national"), eq(competitions.isArchived, false))).groupBy(competitions.id, competitions.name).orderBy(asc(competitions.name)).limit(20),
  ]);
  const seen = new Set<string>();
  const teamsPage = rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true))).slice(0, TEAM_PAGE_SIZE).map((row) => ({
    ...row,
    asset: asset(row, "national_emblem"),
  }));
  return { teams: teamsPage, hasNext: rows.length > TEAM_PAGE_SIZE, total: Number(total[0]?.n ?? 0), featured: teamsPage.filter((row) => row.asset).slice(0, 8), confederations: confederationRows, tournaments: tournamentRows };
}

export async function loadTeamProfile(slug: string, kind: "club" | "national") {
  if (!isTeamSlug(slug)) return null;
  const db = getDb();
  const crest = alias(entityMedia, "crest_media");
  const crestAsset = alias(mediaAssets, "crest_asset");
  const [row] = await db.select({
    id: teams.id, slug: teams.slug, name: teams.name, kind: teams.teamKind, founded: teams.foundedDate, entityId: teams.entityId,
    country: countries.name, confederation: confederations.name, city: clubProfiles.city, website: clubProfiles.websiteUrl,
    stadium: stadiums.name, stadiumSlug: stadiums.slug, capacity: stadiums.capacity, association: nationalTeamProfiles.associationName, fifa: nationalTeamProfiles.fifaCode,
    assetId: crestAsset.id, license: crestAsset.license, attribution: crestAsset.attribution, contentHash: crestAsset.contentHash, mimeType: crestAsset.mimeType, width: crestAsset.width, height: crestAsset.height, verifiedAt: crestAsset.verifiedAt,
  }).from(teams).leftJoin(countries, eq(countries.id, teams.countryId)).leftJoin(confederations, eq(confederations.id, teams.confederationId)).leftJoin(clubProfiles, eq(clubProfiles.teamId, teams.id)).leftJoin(stadiums, eq(stadiums.id, clubProfiles.venueStadiumId)).leftJoin(nationalTeamProfiles, eq(nationalTeamProfiles.teamId, teams.id)).leftJoin(crest, and(eq(crest.entityId, teams.entityId), eq(crest.role, kind === "national" ? "emblem" : "crest"))).leftJoin(crestAsset, eq(crestAsset.id, crest.mediaAssetId)).where(and(eq(teams.slug, slug), eq(teams.teamKind, kind))).limit(1);
  if (!row) return null;
  return { ...row, founded: row.founded, asset: asset({ ...row, entityId: row.entityId }, kind === "national" ? "national_emblem" : "club_crest") };
}

export async function loadSquad(teamId: string, now: Date) {
  const db = getDb();
  const rows = await db.select({
    id: players.id, slug: players.slug, name: players.displayName, dob: players.dateOfBirth, number: playerSeasonMemberships.shirtNumber, start: playerSeasonMemberships.startDate, end: playerSeasonMemberships.endDate, position: playerPositions.positionCode, nationality: countries.name,
    entityId: players.entityId, assetId: mediaAssets.id, license: mediaAssets.license, attribution: mediaAssets.attribution, contentHash: mediaAssets.contentHash, mimeType: mediaAssets.mimeType, width: mediaAssets.width, height: mediaAssets.height, verifiedAt: mediaAssets.verifiedAt,
  }).from(playerSeasonMemberships).innerJoin(players, eq(players.id, playerSeasonMemberships.playerId)).leftJoin(playerPositions, and(eq(playerPositions.playerId, players.id), eq(playerPositions.isPrimary, true))).leftJoin(playerNationalities, and(eq(playerNationalities.playerId, players.id), eq(playerNationalities.isPrimary, true))).leftJoin(countries, eq(countries.id, playerNationalities.countryId)).leftJoin(entityMedia, and(eq(entityMedia.entityId, players.entityId), eq(entityMedia.role, "portrait"))).leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(eq(playerSeasonMemberships.teamId, teamId)).orderBy(asc(players.displayName)).limit(80);
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true))).map((row) => ({
    ...row,
    group: positionGroup(row.position),
    age: ageFromDob(row.dob, now),
    observed: !row.end,
    asset: asset(row, "player_photo"),
  }));
}

export async function loadAppointments(teamId: string) {
  const db = getDb();
  const rows = await db.select({ slug: coaches.slug, name: coaches.displayName, role: coachAppointments.role, start: coachAppointments.startDate, end: coachAppointments.endDate }).from(coachAppointments).innerJoin(coaches, eq(coaches.id, coachAppointments.coachId)).where(eq(coachAppointments.teamId, teamId)).orderBy(desc(coachAppointments.startDate)).limit(12);
  return { rows, state: appointmentState(rows.map((row) => ({ endDate: row.end }))) };
}

export async function loadTeamMatches(input: { teamId: string; mode: "results" | "fixtures"; page: number; now: Date; competitionId?: string | null; season?: string | null; side?: string | null }) {
  const db = getDb();
  const home = alias(teams, "club_home");
  const away = alias(teams, "club_away");
  const filters = [input.side === "home" ? eq(matches.homeTeamId, input.teamId) : input.side === "away" ? eq(matches.awayTeamId, input.teamId) : or(eq(matches.homeTeamId, input.teamId), eq(matches.awayTeamId, input.teamId))!];
  if (input.mode === "results") filters.push(eq(matches.status, "finished"));
  if (input.mode === "fixtures") filters.push(sql`(${matches.status} = 'live' or (${matches.status} = 'scheduled' and ${matches.kickoffAt} >= ${input.now}))`);
  if (input.competitionId && isMatchId(input.competitionId)) filters.push(eq(competitions.id, input.competitionId));
  if (input.season) filters.push(eq(seasons.label, input.season.slice(0, 20)));
  const rows = await db.select({
    id: matches.id, competition: competitions.name, competitionId: competitions.id, home: home.name, away: away.name, status: matches.status, kickoffAt: matches.kickoffAt, kickoffPrecision: matches.kickoffPrecision, homeFt: matchScores.homeScoreFt, awayFt: matchScores.awayScoreFt, homePen: matchScores.homeScorePen, awayPen: matchScores.awayScorePen, homeEt: matchScores.homeScoreEt, awayEt: matchScores.awayScoreEt,
  }).from(matches).innerJoin(home, eq(home.id, matches.homeTeamId)).innerJoin(away, eq(away.id, matches.awayTeamId)).innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).leftJoin(matchScores, eq(matchScores.matchId, matches.id)).where(and(...filters)).orderBy(input.mode === "fixtures" ? asc(matches.kickoffAt) : desc(matches.kickoffAt)).limit(18 + 1).offset(Math.max(0, input.page - 1) * 18);
  return {
    matches: rows.slice(0, 18).map((row) => ({ ...presentMatch({ ...row, now: input.now }), scoreDetail: formatPair(row.homePen, row.awayPen) ? `Penalties ${formatPair(row.homePen, row.awayPen)}` : null })),
    hasNext: rows.length > 18,
  };
}

export async function loadTeamStats(teamId: string) {
  const db = getDb();
  const [row] = await db.select({
    played: sql<number>`count(*) filter (where ${matches.status} = 'finished' and ${matchScores.homeScoreFt} is not null and ${matchScores.awayScoreFt} is not null)::int`,
    wins: sql<number>`count(*) filter (where ${matches.status} = 'finished' and ((${matches.homeTeamId} = ${teamId} and ${matchScores.homeScoreFt} > ${matchScores.awayScoreFt}) or (${matches.awayTeamId} = ${teamId} and ${matchScores.awayScoreFt} > ${matchScores.homeScoreFt})))::int`,
    draws: sql<number>`count(*) filter (where ${matches.status} = 'finished' and ${matchScores.homeScoreFt} is not null and ${matchScores.homeScoreFt} = ${matchScores.awayScoreFt})::int`,
    goalsFor: sql<number | null>`sum(case when ${matches.homeTeamId} = ${teamId} then ${matchScores.homeScoreFt} when ${matches.awayTeamId} = ${teamId} then ${matchScores.awayScoreFt} end) filter (where ${matchScores.homeScoreFt} is not null and ${matchScores.awayScoreFt} is not null)::int`,
    goalsAgainst: sql<number | null>`sum(case when ${matches.homeTeamId} = ${teamId} then ${matchScores.awayScoreFt} when ${matches.awayTeamId} = ${teamId} then ${matchScores.homeScoreFt} end) filter (where ${matchScores.homeScoreFt} is not null and ${matchScores.awayScoreFt} is not null)::int`,
  }).from(matches).leftJoin(matchScores, eq(matchScores.matchId, matches.id)).where(or(eq(matches.homeTeamId, teamId), eq(matches.awayTeamId, teamId)));
  const played = Number(row?.played ?? 0);
  const recent = await db.select({ kickoffAt: matches.kickoffAt, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeFt: matchScores.homeScoreFt, awayFt: matchScores.awayScoreFt, status: matches.status }).from(matches).leftJoin(matchScores, eq(matchScores.matchId, matches.id)).where(or(eq(matches.homeTeamId, teamId), eq(matches.awayTeamId, teamId))).orderBy(desc(matches.kickoffAt)).limit(12);
  return { played, wins: played ? Number(row?.wins ?? 0) : null, draws: played ? Number(row?.draws ?? 0) : null, losses: played ? played - Number(row?.wins ?? 0) - Number(row?.draws ?? 0) : null, goalsFor: row?.goalsFor == null ? null : Number(row.goalsFor), goalsAgainst: row?.goalsAgainst == null ? null : Number(row.goalsAgainst), form: recentForm(teamId, recent.map((item) => ({ ...item, kickoffAt: item.kickoffAt?.toISOString() ?? null }))) };
}

export async function loadTeamHistory(teamId: string) {
  const db = getDb();
  return db.select({
    slug: competitions.slug, competition: competitions.name, season: seasons.label, current: competitionSeasons.isCurrent, name: competitionSeasons.name,
  }).from(competitionParticipants).innerJoin(competitionSeasons, eq(competitionSeasons.id, competitionParticipants.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).where(eq(competitionParticipants.teamId, teamId)).orderBy(desc(seasons.startYear)).limit(12);
}

export async function loadTransferCount(teamId: string) {
  const db = getDb();
  const [row] = await db.select({ n: count() }).from(transfers).where(or(eq(transfers.fromTeamId, teamId), eq(transfers.toTeamId, teamId)));
  return Number(row?.n ?? 0);
}

export async function loadTeamMatchFilters(teamId: string) {
  const db = getDb();
  const rows = await db.select({ id: competitions.id, name: competitions.name, season: seasons.label }).from(matches).innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).where(or(eq(matches.homeTeamId, teamId), eq(matches.awayTeamId, teamId))).groupBy(competitions.id, competitions.name, seasons.label, seasons.startYear).orderBy(desc(seasons.startYear), asc(competitions.name)).limit(40);
  return {
    competitions: [...new Map(rows.map((row) => [row.id, { id: row.id, name: row.name }])).values()],
    seasons: [...new Set(rows.map((row) => row.season))],
  };
}

export async function loadTeamLinks(ids: string[]) {
  if (ids.length === 0) return new Map<string, { slug: string; kind: string }>();
  const db = getDb();
  const rows = await db.select({ id: teams.id, slug: teams.slug, kind: teams.teamKind }).from(teams).where(sql`${teams.id} in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  return new Map(rows.map((row) => [row.id, { slug: row.slug, kind: row.kind }]));
}
