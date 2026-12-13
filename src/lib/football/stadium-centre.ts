import { and, asc, count, eq, ilike, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  clubProfiles,
  countries,
  entityMedia,
  mediaAssets,
  stadiums,
  teamStadiums,
  teams,
} from "@/lib/db/schema/core";
import { matches } from "@/lib/db/schema/matches";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { isMatchId } from "@/lib/football/match-centre";
import { storedMediaAsset } from "@/lib/media/delivery";
import type { MediaAssetDto } from "@/lib/media/read-models";

export const STADIUM_PAGE_SIZE = 24;
export const isStadiumSlug = isCompetitionSlug;

export const CAPACITY_BANDS = [
  { id: "under-20000", label: "Under 20,000" },
  { id: "20000-39999", label: "20,000–39,999" },
  { id: "40000-59999", label: "40,000–59,999" },
  { id: "60000-plus", label: "60,000 and over" },
] as const;

function capacityBounds(band: string | null) {
  if (band === "under-20000") return { min: null, max: 19999 };
  if (band === "20000-39999") return { min: 20000, max: 39999 };
  if (band === "40000-59999") return { min: 40000, max: 59999 };
  if (band === "60000-plus") return { min: 60000, max: null };
  return null;
}

function searchTerm(value: string | null) {
  const term = value?.slice(0, 80).replace(/[%_]/g, "").trim();
  return term ? `%${term}%` : null;
}

function portrait(row: { entityId: string; assetId: string | null; license: string | null; attribution: string | null; contentHash: string | null; mimeType: string | null; width: number | null; height: number | null; verifiedAt: Date | null }) {
  return storedMediaAsset({ ...row, assetType: "stadium_photo" });
}

export async function loadStadiumDirectory(input: { q: string | null; countryId: string | null; city: string | null; capacity: string | null; clubId: string | null; sort: "name" | "capacity"; page: number }) {
  const db = getDb();
  const filters = [eq(stadiums.isArchived, false)];
  const term = searchTerm(input.q);
  if (term) filters.push(ilike(stadiums.name, term));
  if (input.countryId && isMatchId(input.countryId)) filters.push(eq(stadiums.countryId, input.countryId));
  if (input.city) filters.push(eq(stadiums.city, input.city.slice(0, 80)));
  const band = capacityBounds(input.capacity);
  if (band?.min != null) filters.push(sql`${stadiums.capacity} >= ${band.min}`);
  if (band?.max != null) filters.push(sql`${stadiums.capacity} <= ${band.max}`);
  if (input.clubId && isMatchId(input.clubId)) {
    filters.push(sql`exists (select 1 from core.club_profiles p where p.venue_stadium_id = core.stadiums.id and p.team_id = ${input.clubId})`);
  }
  const where = and(...filters);
  const order = input.sort === "capacity" ? [sql`${stadiums.capacity} desc nulls last`, asc(stadiums.name)] : [asc(stadiums.name), asc(stadiums.slug)];
  const [rows, total, countryOptions, cities, clubs, capacities, featured] = await Promise.all([
    db.select({ id: stadiums.id, slug: stadiums.slug, name: stadiums.name, city: stadiums.city, capacity: stadiums.capacity, country: countries.name }).from(stadiums).leftJoin(countries, eq(countries.id, stadiums.countryId)).where(where).orderBy(...order).limit(STADIUM_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * STADIUM_PAGE_SIZE),
    db.select({ n: count() }).from(stadiums).where(where),
    db.select({ id: countries.id, name: countries.name }).from(stadiums).innerJoin(countries, eq(countries.id, stadiums.countryId)).where(eq(stadiums.isArchived, false)).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ city: stadiums.city }).from(stadiums).where(and(eq(stadiums.isArchived, false), sql`${stadiums.city} is not null`)).groupBy(stadiums.city).orderBy(asc(stadiums.city)),
    db.select({ id: teams.id, name: teams.name }).from(clubProfiles).innerJoin(teams, eq(teams.id, clubProfiles.teamId)).where(sql`${clubProfiles.venueStadiumId} is not null`).groupBy(teams.id, teams.name).orderBy(asc(teams.name)),
    db.select({ n: count() }).from(stadiums).where(and(eq(stadiums.isArchived, false), sql`${stadiums.capacity} is not null`)),
    db.select({
      id: stadiums.id, slug: stadiums.slug, name: stadiums.name, city: stadiums.city, capacity: stadiums.capacity, entityId: stadiums.entityId,
      assetId: mediaAssets.id, license: mediaAssets.license, attribution: mediaAssets.attribution, contentHash: mediaAssets.contentHash, mimeType: mediaAssets.mimeType, width: mediaAssets.width, height: mediaAssets.height, verifiedAt: mediaAssets.verifiedAt,
    }).from(stadiums).innerJoin(entityMedia, and(eq(entityMedia.entityId, stadiums.entityId), eq(entityMedia.role, "photo"))).innerJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(stadiums.isArchived, false), sql`${mediaAssets.contentHash} is not null`, sql`${mediaAssets.license} in ('CC0', 'CC-BY', 'CC-BY-SA', 'public_domain')`, sql`${mediaAssets.mimeType} like 'image/%'`)).orderBy(asc(stadiums.name)).limit(8),
  ]);
  return {
    stadiums: rows.slice(0, STADIUM_PAGE_SIZE),
    hasNext: rows.length > STADIUM_PAGE_SIZE,
    total: Number(total[0]?.n ?? 0),
    countries: countryOptions,
    cities: cities.flatMap((row) => (row.city ? [row.city] : [])),
    clubs,
    capacities: Number(capacities[0]?.n ?? 0) > 0,
    featured: featured.flatMap((row) => {
      const asset = portrait(row);
      return asset ? [{ id: row.id, slug: row.slug, name: row.name, asset }] : [];
    }),
  };
}

export async function loadStadium(slug: string) {
  if (!isStadiumSlug(slug)) return null;
  const db = getDb();
  const [row] = await db.select({
    id: stadiums.id, entityId: stadiums.entityId, slug: stadiums.slug, name: stadiums.name, city: stadiums.city, country: countries.name,
    capacity: stadiums.capacity, opened: stadiums.openedDate, latitude: stadiums.latitude, longitude: stadiums.longitude,
    assetId: mediaAssets.id, license: mediaAssets.license, attribution: mediaAssets.attribution, contentHash: mediaAssets.contentHash, mimeType: mediaAssets.mimeType, width: mediaAssets.width, height: mediaAssets.height, verifiedAt: mediaAssets.verifiedAt,
  }).from(stadiums).leftJoin(countries, eq(countries.id, stadiums.countryId)).leftJoin(entityMedia, and(eq(entityMedia.entityId, stadiums.entityId), eq(entityMedia.role, "photo"))).leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId)).where(and(eq(stadiums.slug, slug), eq(stadiums.isArchived, false))).limit(1);
  if (!row) return null;
  const [associations, names, profiles, hostedCount, hosted] = await Promise.all([
    db.select({ slug: teams.slug, name: teams.name, kind: teams.teamKind, from: teamStadiums.validFrom, to: teamStadiums.validTo }).from(teamStadiums).innerJoin(teams, eq(teams.id, teamStadiums.teamId)).where(eq(teamStadiums.stadiumId, row.id)).orderBy(sql`${teamStadiums.validFrom} desc`),
    db.execute<{ name: string; valid_from: string | null; valid_to: string | null }>(sql`select name, valid_from::text, valid_to::text from core.stadium_names where stadium_id = ${row.id}::uuid order by valid_from desc nulls last`),
    db.select({ slug: teams.slug, name: teams.name, kind: teams.teamKind }).from(clubProfiles).innerJoin(teams, eq(teams.id, clubProfiles.teamId)).where(eq(clubProfiles.venueStadiumId, row.id)).orderBy(asc(teams.name)),
    db.select({ n: count() }).from(matches).where(eq(matches.stadiumId, row.id)),
    db.execute<{ id: string; home: string; away: string; status: string; home_ft: number | null; away_ft: number | null; kickoff_at: string | null }>(sql`
      select m.id::text, home.name as home, away.name as away, m.status, s.home_score_ft as home_ft, s.away_score_ft as away_ft, m.kickoff_at::text as kickoff_at
      from matches.matches m
      join core.teams home on home.id = m.home_team_id
      join core.teams away on away.id = m.away_team_id
      left join matches.match_scores s on s.match_id = m.id
      where m.stadium_id = ${row.id}::uuid
      order by m.kickoff_at desc nulls last
      limit 12
    `),
  ]);
  return {
    ...row,
    asset: portrait(row) as MediaAssetDto | null,
    profiles,
    associations,
    names: names.rows,
    hosted: hosted.rows,
    hostedCount: Number(hostedCount[0]?.n ?? 0),
  };
}
