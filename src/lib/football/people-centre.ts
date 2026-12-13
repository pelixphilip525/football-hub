import { and, asc, count, eq, gt, ilike, lte, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  coachAppointments,
  coachNationalities,
  coaches,
  competitionSeasons,
  competitions,
  countries,
  entityMedia,
  mediaAssets,
  playerNationalities,
  playerPositions,
  playerSeasonMemberships,
  players,
  seasons,
  teams,
} from "@/lib/db/schema/core";
import { transfers } from "@/lib/db/schema/history";
import { playerSeasonStatistics, coachSeasonStatistics } from "@/lib/db/schema/statistics";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { ageFromDob, appointmentState } from "@/lib/football/team-centre";
import { isMatchId } from "@/lib/football/match-centre";
import { storedMediaAsset } from "@/lib/media/delivery";
import type { MediaAssetDto } from "@/lib/media/read-models";

export const PEOPLE_PAGE_SIZE = 24;
export const isPersonSlug = isCompetitionSlug;

export const AGE_BANDS = [
  { id: "under-21", label: "Under 21" },
  { id: "21-25", label: "21–25" },
  { id: "26-30", label: "26–30" },
  { id: "31-plus", label: "31 and over" },
] as const;

export function ageBandBounds(band: string, now: Date) {
  const day = now.toISOString().slice(0, 10);
  const years = (countYears: number) => {
    const date = new Date(Date.UTC(now.getUTCFullYear() - countYears, now.getUTCMonth(), now.getUTCDate()));
    return date.toISOString().slice(0, 10);
  };
  if (band === "under-21") return { after: years(21), through: day };
  if (band === "21-25") return { after: years(26), through: years(21) };
  if (band === "26-30") return { after: years(31), through: years(26) };
  if (band === "31-plus") return { after: null, through: years(31) };
  return null;
}

function searchTerm(value: string | null) {
  const term = value?.slice(0, 80).replace(/[%_]/g, "").trim();
  return term ? `%${term}%` : null;
}

function portrait(row: { entityId: string; assetId: string | null; license: string | null; attribution: string | null; contentHash: string | null; mimeType: string | null; width: number | null; height: number | null; verifiedAt: Date | null }, kind: "player_photo" | "coach_photo") {
  return storedMediaAsset({ ...row, assetType: kind });
}

const playerPosition = sql<string | null>`(select position_code from core.player_positions where player_id = core.players.id order by is_primary desc, position_code limit 1)`;
const playerCountry = sql<string | null>`(select c.name from core.player_nationalities n join core.countries c on c.id = n.country_id where n.player_id = core.players.id order by n.is_primary desc, c.name limit 1)`;
const recordedClub = sql<string | null>`(select t.name from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = core.players.id order by m.start_date desc limit 1)`;
const observedMembership = sql<boolean>`exists (select 1 from core.player_season_memberships m where m.player_id = core.players.id and m.end_date is null)`;

export async function loadPlayerDirectory(input: { q: string | null; position: string | null; countryId: string | null; teamId: string | null; competitionId: string | null; age: string | null; page: number; now: Date }) {
  const db = getDb();
  const filters = [eq(players.isArchived, false)];
  const term = searchTerm(input.q);
  if (term) filters.push(or(ilike(players.displayName, term), ilike(players.fullName, term))!);
  if (input.position && /^[a-z0-9_ -]{1,40}$/i.test(input.position)) {
    filters.push(sql`exists (select 1 from core.player_positions p where p.player_id = core.players.id and p.position_code = ${input.position})`);
  }
  if (input.countryId && isMatchId(input.countryId)) {
    filters.push(sql`exists (select 1 from core.player_nationalities n where n.player_id = core.players.id and n.country_id = ${input.countryId})`);
  }
  if (input.teamId && isMatchId(input.teamId)) {
    filters.push(sql`exists (select 1 from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = core.players.id and m.team_id = ${input.teamId} and t.team_kind = 'club')`);
  }
  const bounds = input.age ? ageBandBounds(input.age, input.now) : null;
  if (bounds?.after) filters.push(gt(players.dateOfBirth, bounds.after));
  if (bounds?.through) filters.push(lte(players.dateOfBirth, bounds.through));
  const competitionFilter = input.competitionId && isMatchId(input.competitionId);
  if (competitionFilter) {
    filters.push(sql`exists (select 1 from core.player_season_memberships m join core.competition_seasons cs on cs.id = m.competition_season_id where m.player_id = core.players.id and cs.competition_id = ${input.competitionId})`);
  }
  const where = and(...filters);
  const [rows, total, positions, countryOptions, clubs, competitionOptions, birthdays, featured] = await Promise.all([
    db.select({
      id: players.id,
      slug: players.slug,
      name: players.displayName,
      position: playerPosition,
      country: playerCountry,
      club: recordedClub,
      observed: observedMembership,
    }).from(players).where(where).orderBy(asc(players.displayName), asc(players.slug)).limit(PEOPLE_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * PEOPLE_PAGE_SIZE),
    db.select({ n: count() }).from(players).where(where),
    db.select({ code: playerPositions.positionCode }).from(playerPositions).groupBy(playerPositions.positionCode).orderBy(asc(playerPositions.positionCode)),
    db.select({ id: countries.id, name: countries.name }).from(playerNationalities).innerJoin(countries, eq(countries.id, playerNationalities.countryId)).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ id: teams.id, name: teams.name }).from(playerSeasonMemberships).innerJoin(teams, eq(teams.id, playerSeasonMemberships.teamId)).where(eq(teams.teamKind, "club")).groupBy(teams.id, teams.name).orderBy(asc(teams.name)),
    db.select({ id: competitions.id, name: competitions.name }).from(playerSeasonMemberships).innerJoin(competitionSeasons, eq(competitionSeasons.id, playerSeasonMemberships.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).groupBy(competitions.id, competitions.name).orderBy(asc(competitions.name)),
    db.select({ n: count() }).from(players).where(and(eq(players.isArchived, false), sql`${players.dateOfBirth} is not null`)),
    db.select({
      id: players.id,
      slug: players.slug,
      name: players.displayName,
      entityId: players.entityId,
      assetId: mediaAssets.id,
      license: mediaAssets.license,
      attribution: mediaAssets.attribution,
      contentHash: mediaAssets.contentHash,
      mimeType: mediaAssets.mimeType,
      width: mediaAssets.width,
      height: mediaAssets.height,
      verifiedAt: mediaAssets.verifiedAt,
    }).from(players).innerJoin(entityMedia, and(eq(entityMedia.entityId, players.entityId), eq(entityMedia.role, "portrait"))).innerJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(players.isArchived, false), sql`${mediaAssets.contentHash} is not null`, sql`${mediaAssets.license} in ('CC0', 'CC-BY', 'CC-BY-SA', 'public_domain')`, sql`${mediaAssets.mimeType} like 'image/%'`)).orderBy(asc(players.displayName)).limit(8),
  ]);
  return {
    players: rows.slice(0, PEOPLE_PAGE_SIZE),
    hasNext: rows.length > PEOPLE_PAGE_SIZE,
    total: Number(total[0]?.n ?? 0),
    positions: positions.map((row) => row.code),
    countries: countryOptions,
    clubs,
    competitions: competitionOptions,
    ages: Number(birthdays[0]?.n ?? 0) > 0,
    featured: featured.flatMap((row) => {
      const asset = portrait(row, "player_photo");
      return asset ? [{ id: row.id, slug: row.slug, name: row.name, asset }] : [];
    }),
  };
}

export async function loadPlayer(slug: string, now: Date) {
  if (!isPersonSlug(slug)) return null;
  const db = getDb();
  const rows = await db.select({
    id: players.id,
    entityId: players.entityId,
    slug: players.slug,
    fullName: players.fullName,
    name: players.displayName,
    dateOfBirth: players.dateOfBirth,
    placeOfBirth: players.placeOfBirth,
    heightCm: players.heightCm,
    weightKg: players.weightKg,
    preferredFoot: players.preferredFoot,
    assetId: mediaAssets.id,
    license: mediaAssets.license,
    attribution: mediaAssets.attribution,
    contentHash: mediaAssets.contentHash,
    mimeType: mediaAssets.mimeType,
    width: mediaAssets.width,
    height: mediaAssets.height,
    verifiedAt: mediaAssets.verifiedAt,
  }).from(players).leftJoin(entityMedia, and(eq(entityMedia.entityId, players.entityId), eq(entityMedia.role, "portrait"))).leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(players.slug, slug), eq(players.isArchived, false))).limit(1);
  const player = rows[0];
  if (!player) return null;
  const [positions, nationalities, career, stats, moved, gallery] = await Promise.all([
    db.select({ code: playerPositions.positionCode, primary: playerPositions.isPrimary }).from(playerPositions).where(eq(playerPositions.playerId, player.id)).orderBy(sql`${playerPositions.isPrimary} desc`, asc(playerPositions.positionCode)),
    db.select({ name: countries.name, primary: playerNationalities.isPrimary }).from(playerNationalities).innerJoin(countries, eq(countries.id, playerNationalities.countryId)).where(eq(playerNationalities.playerId, player.id)).orderBy(sql`${playerNationalities.isPrimary} desc`, asc(countries.name)),
    db.select({
      id: playerSeasonMemberships.id,
      team: teams.name,
      slug: teams.slug,
      kind: teams.teamKind,
      number: playerSeasonMemberships.shirtNumber,
      start: playerSeasonMemberships.startDate,
      end: playerSeasonMemberships.endDate,
      season: seasons.label,
      competition: competitions.name,
    }).from(playerSeasonMemberships).innerJoin(teams, eq(teams.id, playerSeasonMemberships.teamId)).leftJoin(competitionSeasons, eq(competitionSeasons.id, playerSeasonMemberships.competitionSeasonId)).leftJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).leftJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).where(eq(playerSeasonMemberships.playerId, player.id)).orderBy(sql`${playerSeasonMemberships.startDate} desc`),
    db.select({
      appearances: playerSeasonStatistics.appearances,
      minutes: playerSeasonStatistics.minutesPlayed,
      goals: playerSeasonStatistics.goals,
      assists: playerSeasonStatistics.assists,
      competition: competitions.name,
      season: seasons.label,
      team: teams.name,
    }).from(playerSeasonStatistics).leftJoin(competitionSeasons, eq(competitionSeasons.id, playerSeasonStatistics.competitionSeasonId)).leftJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).leftJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).leftJoin(teams, eq(teams.id, playerSeasonStatistics.teamId)).where(eq(playerSeasonStatistics.playerId, player.id)),
    db.select({ n: count() }).from(transfers).where(eq(transfers.playerId, player.id)),
    db.select({
      entityId: players.entityId,
      assetId: mediaAssets.id,
      license: mediaAssets.license,
      attribution: mediaAssets.attribution,
      contentHash: mediaAssets.contentHash,
      mimeType: mediaAssets.mimeType,
      width: mediaAssets.width,
      height: mediaAssets.height,
      verifiedAt: mediaAssets.verifiedAt,
    }).from(entityMedia).innerJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).innerJoin(players, eq(players.entityId, entityMedia.entityId)).where(and(eq(entityMedia.entityId, player.entityId), eq(entityMedia.role, "portrait"))),
  ]);
  return {
    ...player,
    asset: portrait(player, "player_photo"),
    age: ageFromDob(player.dateOfBirth, now),
    positions,
    nationalities,
    career,
    stats,
    transfers: Number(moved[0]?.n ?? 0),
    gallery: gallery.map((row) => portrait(row, "player_photo")).filter((item): item is MediaAssetDto => item != null),
  };
}

const coachCountry = sql<string | null>`(select c.name from core.coach_nationalities n join core.countries c on c.id = n.country_id where n.coach_id = core.coaches.id order by n.is_primary desc, c.name limit 1)`;

export async function loadCoachDirectory(input: { q: string | null; countryId: string | null; clubId: string | null; nationalId: string | null; page: number }) {
  const db = getDb();
  const filters = [eq(coaches.isArchived, false)];
  const term = searchTerm(input.q);
  if (term) filters.push(or(ilike(coaches.displayName, term), ilike(coaches.fullName, term))!);
  if (input.countryId && isMatchId(input.countryId)) {
    filters.push(sql`exists (select 1 from core.coach_nationalities n where n.coach_id = core.coaches.id and n.country_id = ${input.countryId})`);
  }
  if (input.clubId && isMatchId(input.clubId)) {
    filters.push(sql`exists (select 1 from core.coach_appointments a join core.teams t on t.id = a.team_id where a.coach_id = core.coaches.id and a.team_id = ${input.clubId} and t.team_kind = 'club')`);
  }
  if (input.nationalId && isMatchId(input.nationalId)) {
    filters.push(sql`exists (select 1 from core.coach_appointments a join core.teams t on t.id = a.team_id where a.coach_id = core.coaches.id and a.team_id = ${input.nationalId} and t.team_kind = 'national')`);
  }
  const where = and(...filters);
  const [rows, total, countryOptions, clubs, nationals, featured] = await Promise.all([
    db.select({ id: coaches.id, slug: coaches.slug, name: coaches.displayName, country: coachCountry }).from(coaches).where(where).orderBy(asc(coaches.displayName), asc(coaches.slug)).limit(PEOPLE_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * PEOPLE_PAGE_SIZE),
    db.select({ n: count() }).from(coaches).where(where),
    db.select({ id: countries.id, name: countries.name }).from(coachNationalities).innerJoin(countries, eq(countries.id, coachNationalities.countryId)).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ id: teams.id, name: teams.name }).from(coachAppointments).innerJoin(teams, eq(teams.id, coachAppointments.teamId)).where(eq(teams.teamKind, "club")).groupBy(teams.id, teams.name).orderBy(asc(teams.name)),
    db.select({ id: teams.id, name: teams.name }).from(coachAppointments).innerJoin(teams, eq(teams.id, coachAppointments.teamId)).where(eq(teams.teamKind, "national")).groupBy(teams.id, teams.name).orderBy(asc(teams.name)),
    db.select({
      id: coaches.id,
      slug: coaches.slug,
      name: coaches.displayName,
      entityId: coaches.entityId,
      assetId: mediaAssets.id,
      license: mediaAssets.license,
      attribution: mediaAssets.attribution,
      contentHash: mediaAssets.contentHash,
      mimeType: mediaAssets.mimeType,
      width: mediaAssets.width,
      height: mediaAssets.height,
      verifiedAt: mediaAssets.verifiedAt,
    }).from(coaches).innerJoin(entityMedia, and(eq(entityMedia.entityId, coaches.entityId), eq(entityMedia.role, "portrait"))).innerJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(coaches.isArchived, false), sql`${mediaAssets.contentHash} is not null`, sql`${mediaAssets.license} in ('CC0', 'CC-BY', 'CC-BY-SA', 'public_domain')`, sql`${mediaAssets.mimeType} like 'image/%'`)).orderBy(asc(coaches.displayName)).limit(8),
  ]);
  return {
    coaches: rows.slice(0, PEOPLE_PAGE_SIZE),
    hasNext: rows.length > PEOPLE_PAGE_SIZE,
    total: Number(total[0]?.n ?? 0),
    countries: countryOptions,
    clubs,
    nationals,
    featured: featured.flatMap((row) => {
      const asset = portrait(row, "coach_photo");
      return asset ? [{ id: row.id, slug: row.slug, name: row.name, asset }] : [];
    }),
  };
}

export async function loadCoach(slug: string, now: Date) {
  if (!isPersonSlug(slug)) return null;
  const db = getDb();
  const rows = await db.select({
    id: coaches.id,
    entityId: coaches.entityId,
    slug: coaches.slug,
    fullName: coaches.fullName,
    name: coaches.displayName,
    dateOfBirth: coaches.dateOfBirth,
    assetId: mediaAssets.id,
    license: mediaAssets.license,
    attribution: mediaAssets.attribution,
    contentHash: mediaAssets.contentHash,
    mimeType: mediaAssets.mimeType,
    width: mediaAssets.width,
    height: mediaAssets.height,
    verifiedAt: mediaAssets.verifiedAt,
  }).from(coaches).leftJoin(entityMedia, and(eq(entityMedia.entityId, coaches.entityId), eq(entityMedia.role, "portrait"))).leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(coaches.slug, slug), eq(coaches.isArchived, false))).limit(1);
  const coach = rows[0];
  if (!coach) return null;
  const [nationalities, appointments, records, gallery] = await Promise.all([
    db.select({ name: countries.name }).from(coachNationalities).innerJoin(countries, eq(countries.id, coachNationalities.countryId)).where(eq(coachNationalities.coachId, coach.id)).orderBy(sql`${coachNationalities.isPrimary} desc`, asc(countries.name)),
    db.select({
      id: coachAppointments.id,
      team: teams.name,
      slug: teams.slug,
      kind: teams.teamKind,
      role: coachAppointments.role,
      start: coachAppointments.startDate,
      end: coachAppointments.endDate,
    }).from(coachAppointments).innerJoin(teams, eq(teams.id, coachAppointments.teamId)).where(eq(coachAppointments.coachId, coach.id)).orderBy(sql`${coachAppointments.startDate} desc`),
    db.select({
      played: coachSeasonStatistics.matches,
      wins: coachSeasonStatistics.wins,
      draws: coachSeasonStatistics.draws,
      losses: coachSeasonStatistics.losses,
      competition: competitions.name,
      season: seasons.label,
    }).from(coachSeasonStatistics).leftJoin(competitionSeasons, eq(competitionSeasons.id, coachSeasonStatistics.competitionSeasonId)).leftJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).leftJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).where(eq(coachSeasonStatistics.coachId, coach.id)),
    db.select({
      assetId: mediaAssets.id,
      license: mediaAssets.license,
      attribution: mediaAssets.attribution,
      contentHash: mediaAssets.contentHash,
      mimeType: mediaAssets.mimeType,
      width: mediaAssets.width,
      height: mediaAssets.height,
      verifiedAt: mediaAssets.verifiedAt,
    }).from(entityMedia).innerJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(entityMedia.entityId, coach.entityId), eq(entityMedia.role, "portrait"))),
  ]);
  return {
    ...coach,
    asset: portrait(coach, "coach_photo"),
    age: ageFromDob(coach.dateOfBirth, now),
    nationalities,
    appointments,
    state: appointmentState(appointments.map((row) => ({ endDate: row.end }))),
    records,
    gallery: gallery.map((row) => portrait({ ...row, entityId: coach.entityId }, "coach_photo")).filter((item): item is MediaAssetDto => item != null),
  };
}
