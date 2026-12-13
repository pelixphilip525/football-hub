import { unstable_cache } from "next/cache";
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db/client";
import {
  coaches,
  competitions,
  competitionSeasons,
  seasons,
  entityMedia,
  mediaAssets,
  players,
  stadiums,
  teams,
} from "@/lib/db/schema/core";
import { transfers } from "@/lib/db/schema/history";
import { matchScores, matches } from "@/lib/db/schema/matches";
import { standingRows, standings as standingsTable } from "@/lib/db/schema/statistics";
import { formatMatchKickoff } from "@/lib/football/kickoff-display";
import { storedMediaAsset } from "@/lib/media/delivery";
import type { MediaAssetDto } from "@/lib/media/read-models";
import { deriveLeagueTable, type HistoricalFixture, type KickoffPrecision } from "@/lib/statistics/historical";

export type DashboardMatch = {
  id: string;
  competition: string;
  home: string;
  away: string;
  status: string;
  live: boolean;
  score: string | null;
  date: string | null;
  time: string | null;
  homeAsset: MediaAssetDto | null;
  awayAsset: MediaAssetDto | null;
  homeHref: string | null;
  awayHref: string | null;
};

export type HomeEntity = {
  id: string;
  name: string;
  detail: string | null;
  asset: MediaAssetDto | null;
  kind: "competition" | "club" | "national_team" | "player" | "stadium";
  href?: string;
};

export function parseMatchday(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;
  return value;
}

export function presentDashboardMatch(input: {
  id: string;
  competition: string;
  home: string;
  away: string;
  status: string;
  kickoffAt: Date | string | null;
  kickoffPrecision: string | null;
  homeFt: number | null;
  awayFt: number | null;
  homeAsset?: MediaAssetDto | null;
  awayAsset?: MediaAssetDto | null;
  homeSlug?: string | null;
  awaySlug?: string | null;
  homeKind?: string | null;
  awayKind?: string | null;
}): DashboardMatch {
  const kickoff = formatMatchKickoff({ kickoffAt: input.kickoffAt, kickoffPrecision: input.kickoffPrecision });
  const time = kickoff.showTime && input.kickoffAt ? new Date(input.kickoffAt).toISOString().slice(11, 16) : null;
  return {
    id: input.id,
    competition: input.competition,
    home: input.home,
    away: input.away,
    status: input.status,
    live: input.status === "live",
    score: input.homeFt == null || input.awayFt == null ? null : `${input.homeFt}–${input.awayFt}`,
    date: kickoff.isoDate,
    time,
    homeAsset: input.homeAsset ?? null,
    awayAsset: input.awayAsset ?? null,
    homeHref: input.homeSlug ? `${input.homeKind === "national" ? "/national-teams" : "/clubs"}/${input.homeSlug}` : null,
    awayHref: input.awaySlug ? `${input.awayKind === "national" ? "/national-teams" : "/clubs"}/${input.awaySlug}` : null,
  };
}

const dateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function selectMatchday(dates: string[], today: string, requested: string | null) {
  if (requested) return requested;
  const ordered = [...dates].sort();
  if (ordered.includes(today)) return today;
  return ordered.filter((day) => day <= today).at(-1) ?? ordered[0] ?? null;
}

export function formatUtcDay(isoDate: string, style: "short" | "long" = "short") {
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  return style === "long" ? fullDate.format(parsed) : dateLabel.format(parsed);
}

type AssetFields = {
  entityId: string;
  assetId: string | null;
  license: string | null;
  attribution: string | null;
  contentHash: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  verifiedAt: Date | null;
};

function assetOf(row: AssetFields, assetType: MediaAssetDto["assetType"]) {
  return storedMediaAsset({ ...row, assetType });
}

async function matchQuery(where: ReturnType<typeof eq> | ReturnType<typeof and>, order: "asc" | "desc", limit: number) {
  const db = getDb();
  const home = alias(teams, "home_team");
  const away = alias(teams, "away_team");
  const homeMedia = alias(entityMedia, "home_media");
  const awayMedia = alias(entityMedia, "away_media");
  const homeAsset = alias(mediaAssets, "home_asset");
  const awayAsset = alias(mediaAssets, "away_asset");
  const rows = await db
    .select({
      id: matches.id,
      competition: competitions.name,
      home: home.name,
      away: away.name,
      homeSlug: home.slug,
      awaySlug: away.slug,
      homeKind: home.teamKind,
      awayKind: away.teamKind,
      homeEntityId: home.entityId,
      awayEntityId: away.entityId,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
      homeAssetId: homeAsset.id,
      homeLicense: homeAsset.license,
      homeAttribution: homeAsset.attribution,
      homeHash: homeAsset.contentHash,
      homeMime: homeAsset.mimeType,
      homeWidth: homeAsset.width,
      homeHeight: homeAsset.height,
      homeVerified: homeAsset.verifiedAt,
      awayAssetId: awayAsset.id,
      awayLicense: awayAsset.license,
      awayAttribution: awayAsset.attribution,
      awayHash: awayAsset.contentHash,
      awayMime: awayAsset.mimeType,
      awayWidth: awayAsset.width,
      awayHeight: awayAsset.height,
      awayVerified: awayAsset.verifiedAt,
    })
    .from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .leftJoin(homeMedia, and(eq(homeMedia.entityId, home.entityId), sql`${homeMedia.role} = case when ${home.teamKind} = 'national' then 'emblem' else 'crest' end`))
    .leftJoin(homeAsset, eq(homeAsset.id, homeMedia.mediaAssetId))
    .leftJoin(awayMedia, and(eq(awayMedia.entityId, away.entityId), sql`${awayMedia.role} = case when ${away.teamKind} = 'national' then 'emblem' else 'crest' end`))
    .leftJoin(awayAsset, eq(awayAsset.id, awayMedia.mediaAssetId))
    .where(where)
    .orderBy(order === "asc" ? asc(matches.kickoffAt) : desc(matches.kickoffAt), asc(matches.id))
    .limit(limit);
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true))).map((row) =>
    presentDashboardMatch({
      ...row,
      homeAsset: assetOf({
        entityId: row.homeEntityId,
        assetId: row.homeAssetId,
        license: row.homeLicense,
        attribution: row.homeAttribution,
        contentHash: row.homeHash,
        mimeType: row.homeMime,
        width: row.homeWidth,
        height: row.homeHeight,
        verifiedAt: row.homeVerified,
      }, row.homeKind === "national" ? "national_emblem" : "club_crest"),
      awayAsset: assetOf({
        entityId: row.awayEntityId,
        assetId: row.awayAssetId,
        license: row.awayLicense,
        attribution: row.awayAttribution,
        contentHash: row.awayHash,
        mimeType: row.awayMime,
        width: row.awayWidth,
        height: row.awayHeight,
        verifiedAt: row.awayVerified,
      }, row.awayKind === "national" ? "national_emblem" : "club_crest"),
    }),
  );
}

function credit(value: string | null) {
  if (!value) return null;
  const author = value.split(". License")[0]?.trim();
  return author || null;
}

function uniqueById<T extends { id: string }>(rows: T[], limit: number) {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true))).slice(0, limit);
}

async function loadHomepageData(nowIso: string, requestedDay: string | null) {
  const now = new Date(nowIso);
  const db = getDb();
  const [span, dayRows, live, upcoming, recent, competitionRows, playerRows, nationalRows, venueRows, seasonRows, archiveRows] = await Promise.all([
    db.select({
      matches: sql<number>`count(*)::int`,
      finished: sql<number>`count(*) filter (where ${matches.status} = 'finished')::int`,
      live: sql<number>`count(*) filter (where ${matches.status} = 'live')::int`,
      future: sql<number>`count(*) filter (where ${matches.status} = 'scheduled' and ${matches.kickoffAt} >= ${now})::int`,
      pastScheduled: sql<number>`count(*) filter (where ${matches.status} = 'scheduled' and ${matches.kickoffAt} < ${now})::int`,
      earliest: sql<Date | null>`min(${matches.kickoffAt}) filter (where ${matches.status} = 'finished')`,
      latest: sql<Date | null>`max(${matches.kickoffAt}) filter (where ${matches.status} = 'finished')`,
    }).from(matches),
    db.select({ day: sql<string>`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')` })
      .from(matches)
      .where(and(
        gte(matches.kickoffAt, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 2))),
        lt(matches.kickoffAt, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 8))),
        sql`not (${matches.status} = 'scheduled' and ${matches.kickoffAt} < ${now})`,
      ))
      .groupBy(sql`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')`)
      .orderBy(asc(sql`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')`)),
    matchQuery(eq(matches.status, "live"), "asc", 6),
    matchQuery(and(eq(matches.status, "scheduled"), gte(matches.kickoffAt, now)), "asc", 6),
    matchQuery(eq(matches.status, "finished"), "desc", 8),
    db.select({
      id: competitions.id,
      name: competitions.name,
      slug: competitions.slug,
      entityId: competitions.entityId,
      assetId: mediaAssets.id,
      license: mediaAssets.license,
      attribution: mediaAssets.attribution,
      contentHash: mediaAssets.contentHash,
      mimeType: mediaAssets.mimeType,
      width: mediaAssets.width,
      height: mediaAssets.height,
      verifiedAt: mediaAssets.verifiedAt,
    })
      .from(competitions)
      .leftJoin(entityMedia, and(eq(entityMedia.entityId, competitions.entityId), eq(entityMedia.role, "crest")))
      .leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId))
      .where(and(eq(competitions.isArchived, false), eq(competitions.isFeatured, true)))
      .orderBy(sql`${mediaAssets.id} is null`, asc(competitions.name))
      .limit(8),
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
    })
      .from(players)
      .leftJoin(entityMedia, and(eq(entityMedia.entityId, players.entityId), eq(entityMedia.role, "portrait")))
      .leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId))
      .where(eq(players.isArchived, false))
      .orderBy(sql`${mediaAssets.id} is null`, asc(players.displayName))
      .limit(16),
    db.select({
      id: teams.id,
      name: teams.name,
      slug: teams.slug,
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
      .from(teams)
      .leftJoin(entityMedia, and(eq(entityMedia.entityId, teams.entityId), eq(entityMedia.role, "emblem")))
      .leftJoin(mediaAssets, eq(mediaAssets.id, entityMedia.mediaAssetId))
      .where(and(eq(teams.teamKind, "national"), eq(teams.isArchived, false)))
      .orderBy(sql`${mediaAssets.id} is null`, asc(teams.name))
      .limit(16),
    db.select({ id: stadiums.id, slug: stadiums.slug, name: stadiums.name, city: stadiums.city, capacity: stadiums.capacity, entityId: stadiums.entityId })
      .from(stadiums)
      .where(and(eq(stadiums.isArchived, false), sql`${stadiums.capacity} is not null`))
      .orderBy(desc(stadiums.capacity))
      .limit(6),
    db.select({
      id: competitionSeasons.id,
      competition: competitions.name,
      season: competitionSeasons.name,
      slug: competitions.slug,
      label: seasons.label,
    })
      .from(matches)
      .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
      .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
      .innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId))
      .where(and(eq(matches.status, "finished"), eq(competitions.competitionType, "league")))
      .groupBy(competitionSeasons.id, competitions.name, competitionSeasons.name, competitions.slug, seasons.label)
      .orderBy(sql`max(${matches.kickoffAt}) desc, count(*) desc`)
      .limit(1),
    db.select({ name: competitions.name, total: sql<number>`count(*)::int` })
      .from(matches)
      .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
      .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
      .groupBy(competitions.id, competitions.name)
      .orderBy(desc(sql`count(*)`))
      .limit(6),
  ]);

  const today = nowIso.slice(0, 10);
  const dates = dayRows.map((row) => String(row.day).slice(0, 10));
  const matchday = selectMatchday(dates, today, requestedDay);
  const dayStart = matchday ? new Date(`${matchday}T00:00:00.000Z`) : null;
  const dayEnd = dayStart ? new Date(dayStart.getTime() + 86_400_000) : null;
  const matchdayMatches = dayStart && dayEnd
    ? await matchQuery(and(gte(matches.kickoffAt, dayStart), lt(matches.kickoffAt, dayEnd), sql`not (${matches.status} = 'scheduled' and ${matches.kickoffAt} < ${now})`), "asc", 12)
    : [];

  const [competitionCount, clubCount, nationalCount, playerCount, stadiumCount, coachCount] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(competitions).where(eq(competitions.isArchived, false)),
    db.select({ n: sql<number>`count(*)::int` }).from(teams).where(and(eq(teams.teamKind, "club"), eq(teams.isArchived, false))),
    db.select({ n: sql<number>`count(*)::int` }).from(teams).where(and(eq(teams.teamKind, "national"), eq(teams.isArchived, false))),
    db.select({ n: sql<number>`count(*)::int` }).from(players).where(eq(players.isArchived, false)),
    db.select({ n: sql<number>`count(*)::int` }).from(stadiums).where(eq(stadiums.isArchived, false)),
    db.select({ n: sql<number>`count(*)::int` }).from(coaches).where(eq(coaches.isArchived, false)),
  ]);

  const current = seasonRows[0] ?? null;
  let standings: Array<{ team: string; played: number; wins: number; draws: number; losses: number; goalDifference: number; points: number }> = [];
  let standingsTitle = "Standings";
  let standingsHref: string | null = null;
  let standingsNote = "";
  if (current) {
    const official = await db.select({
      team: teams.name,
      played: standingRows.played,
      wins: standingRows.won,
      draws: standingRows.drawn,
      losses: standingRows.lost,
      goalDifference: standingRows.goalDifference,
      points: standingRows.points,
    }).from(standingRows)
      .innerJoin(standingsTable, eq(standingsTable.id, standingRows.standingsId))
      .innerJoin(teams, eq(teams.id, standingRows.teamId))
      .where(eq(standingsTable.competitionSeasonId, current.id))
      .orderBy(asc(standingRows.rank))
      .limit(8);
    standingsTitle = current.season || current.competition;
    standingsHref = `/competitions/${current.slug}?tab=standings&season=${encodeURIComponent(current.label)}`;
    if (official.length > 0) {
      standings = official.map((row) => ({
        team: row.team,
        played: row.played ?? 0,
        wins: row.wins ?? 0,
        draws: row.draws ?? 0,
        losses: row.losses ?? 0,
        goalDifference: row.goalDifference ?? 0,
        points: row.points ?? 0,
      }));
      standingsNote = "Official stored table.";
    }
  }
  if (current && standings.length === 0) {
    const home = alias(teams, "table_home");
    const away = alias(teams, "table_away");
    const fixtures = await db
      .select({
        id: matches.id,
        homeTeamId: matches.homeTeamId,
        awayTeamId: matches.awayTeamId,
        homeName: home.name,
        awayName: away.name,
        kickoffAt: matches.kickoffAt,
        kickoffPrecision: matches.kickoffPrecision,
        competitionSeasonId: matches.competitionSeasonId,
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
      .where(and(eq(matches.competitionSeasonId, current.id), eq(matches.status, "finished")))
      .limit(420);
    const names = new Map<string, string>();
    const historical: HistoricalFixture[] = fixtures.map((row) => {
      names.set(row.homeTeamId, row.homeName);
      names.set(row.awayTeamId, row.awayName);
      const precision: KickoffPrecision = row.kickoffPrecision === "date" || row.kickoffPrecision === "unknown" ? row.kickoffPrecision : "exact";
      return {
        id: row.id,
        status: "finished",
        homeTeamId: row.homeTeamId,
        awayTeamId: row.awayTeamId,
        kickoffAt: row.kickoffAt?.toISOString() ?? null,
        kickoffPrecision: precision,
        competitionSeasonId: row.competitionSeasonId,
        roundName: row.roundName,
        stageId: row.stageId,
        homeFt: row.homeFt,
        awayFt: row.awayFt,
        homeEt: row.homeEt,
        awayEt: row.awayEt,
        homePen: row.homePen,
        awayPen: row.awayPen,
      };
    });
    const table = deriveLeagueTable({ fixtures: historical, calculatedAt: now.toISOString(), scope: current.competition });
    standings = table.rows.slice(0, 8).map((row) => ({
      team: names.get(row.teamId) ?? "Unknown team",
      played: row.played,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      goalDifference: row.goalDifference,
      points: row.points,
    }));
    standingsTitle = current.season || current.competition;
    standingsHref = `/competitions/${current.slug}?tab=standings&season=${encodeURIComponent(current.label)}`;
    standingsNote = fixtures.length >= 420
      ? "Preview from the first 420 stored results. Calculated from regulation scores. Not an official table."
      : "Calculated from stored regulation scores. Tie-breakers and point deductions are not included.";
  }

  const transferRows = await db.select({
    id: transfers.id,
    player: players.displayName,
    date: transfers.effectiveDate,
    type: transfers.transferType,
  }).from(transfers).innerJoin(players, eq(players.id, transfers.playerId)).orderBy(desc(transfers.effectiveDate)).limit(4);

  const totals = span[0];
  const earliest = totals?.earliest ? new Date(totals.earliest).toISOString().slice(0, 10) : null;
  const latest = totals?.latest ? new Date(totals.latest).toISOString().slice(0, 10) : null;
  return {
    archive: {
      matches: Number(totals?.matches ?? 0),
      finished: Number(totals?.finished ?? 0),
      live: Number(totals?.live ?? 0),
      future: Number(totals?.future ?? 0),
      pastScheduled: Number(totals?.pastScheduled ?? 0),
      earliest,
      latest,
      competitions: Number(competitionCount[0]?.n ?? 0),
      clubs: Number(clubCount[0]?.n ?? 0),
      nationalTeams: Number(nationalCount[0]?.n ?? 0),
      players: Number(playerCount[0]?.n ?? 0),
      stadiums: Number(stadiumCount[0]?.n ?? 0),
      coaches: Number(coachCount[0]?.n ?? 0),
    },
    today,
    live,
    upcoming,
    recent,
    matchday,
    latestDay: today,
    dates: matchday && !dates.includes(matchday) ? [matchday, ...dates] : dates,
    matchdayMatches,
    competitions: competitionRows.map((row) => ({
      id: row.id,
      name: row.name,
      detail: null,
      asset: assetOf(row, "competition_logo"),
      kind: "competition" as const,
      href: `/competitions/${row.slug}`,
    })),
    clubs: uniqueById(recent.flatMap((match) => {
      const rows: HomeEntity[] = [];
      if (match.homeHref?.startsWith("/clubs/")) rows.push({ id: match.homeHref, name: match.home, detail: match.competition, asset: match.homeAsset, kind: "club", href: match.homeHref });
      if (match.awayHref?.startsWith("/clubs/")) rows.push({ id: match.awayHref, name: match.away, detail: match.competition, asset: match.awayAsset, kind: "club", href: match.awayHref });
      return rows;
    }), 8),
    players: uniqueById(playerRows, 8).map((row) => ({
      id: row.id,
      name: row.name,
      detail: credit(row.attribution),
      asset: assetOf(row, "player_photo"),
      kind: "player" as const,
      href: `/players/${row.slug}`,
    })),
    nationalTeams: uniqueById(nationalRows, 8).map((row) => ({
      id: row.id,
      name: row.name,
      detail: credit(row.attribution),
      asset: assetOf(row, "national_emblem"),
      kind: "national_team" as const,
      href: `/national-teams/${row.slug}`,
    })),
    stadiums: venueRows.map((row) => ({
      id: row.id,
      name: row.name,
      detail: [row.city, row.capacity ? row.capacity.toLocaleString("en-GB") : null].filter(Boolean).join(" · ") || null,
      asset: null,
      kind: "stadium" as const,
      href: `/stadiums/${row.slug}`,
    })),
    transfers: transferRows.map((row) => ({
      id: row.id,
      name: row.player,
      detail: [row.date, row.type.replaceAll("_", " ")].filter(Boolean).join(" · ") || null,
      href: `/transfers/${row.id}`,
    })),
    standings,
    standingsTitle,
    standingsHref,
    standingsNote,
    archiveCompetitions: archiveRows.map((row) => ({ name: row.name, total: Number(row.total) })),
  };
}

const cachedHomepage = unstable_cache(loadHomepageData, ["homepage-dashboard-9"], { revalidate: 300 });

export async function loadHomepage(now: Date, requestedDay?: string | null) {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
  return cachedHomepage(minute, parseMatchday(requestedDay));
}
