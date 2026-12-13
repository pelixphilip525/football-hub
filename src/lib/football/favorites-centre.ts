import { and, asc, eq } from "drizzle-orm";
import postgres from "postgres";
import { getDb } from "@/lib/db/client";
import { getDirectDatabaseUrl } from "@/lib/db/urls";
import { coaches, competitions, players, stadiums, teams } from "@/lib/db/schema/core";
import { matches } from "@/lib/db/schema/matches";
import { userFavorites } from "@/lib/db/schema/app";
import { alias } from "drizzle-orm/pg-core";

export type FavoriteKind = "team" | "player" | "competition" | "match" | "coach" | "stadium";
export type SquadSql = postgres.Sql | postgres.TransactionSql;

const home = alias(teams, "favorite_home");
const away = alias(teams, "favorite_away");

export type FavoriteRow = {
  id: string;
  kind: FavoriteKind;
  group: "Clubs" | "National teams" | "Players" | "Coaches" | "Stadiums" | "Competitions" | "Matches";
  label: string;
  href: string;
};

export async function favoriteKindReady(kind: FavoriteKind) {
  if (kind !== "coach" && kind !== "stadium") return true;
  const column = kind === "coach" ? "coach_id" : "stadium_id";
  const sql = postgres(getDirectDatabaseUrl(), { max: 1, idle_timeout: 5, connect_timeout: 20, onnotice: () => undefined });
  try {
    const rows = await sql<{ ok: boolean }[]>`
      select exists (
        select 1 from information_schema.columns
        where table_schema = 'app' and table_name = 'user_favorites' and column_name = ${column}
      ) as ok
    `;
    return rows[0]?.ok === true;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export async function listOwnedFavorites(profileId: string): Promise<FavoriteRow[]> {
  const db = getDb();
  const rows = await db.select({
    id: userFavorites.id,
    type: userFavorites.favoriteType,
    teamName: teams.name,
    teamSlug: teams.slug,
    teamKind: teams.teamKind,
    playerName: players.displayName,
    playerSlug: players.slug,
    competitionName: competitions.name,
    competitionSlug: competitions.slug,
    home: home.name,
    away: away.name,
    matchId: matches.id,
  }).from(userFavorites)
    .leftJoin(teams, eq(teams.id, userFavorites.teamId))
    .leftJoin(players, eq(players.id, userFavorites.playerId))
    .leftJoin(competitions, eq(competitions.id, userFavorites.competitionId))
    .leftJoin(matches, eq(matches.id, userFavorites.matchId))
    .leftJoin(home, eq(home.id, matches.homeTeamId))
    .leftJoin(away, eq(away.id, matches.awayTeamId))
    .where(eq(userFavorites.userProfileId, profileId))
    .orderBy(asc(teams.name), asc(players.displayName), asc(competitions.name))
    .limit(200);
  const listed = rows.flatMap((row): FavoriteRow[] => {
    if (row.type === "team" && row.teamSlug && row.teamName) {
      const national = row.teamKind === "national";
      return [{ id: row.id, kind: "team" as const, group: national ? "National teams" as const : "Clubs" as const, label: row.teamName, href: `${national ? "/national-teams" : "/clubs"}/${row.teamSlug}` }];
    }
    if (row.type === "player" && row.playerSlug && row.playerName) return [{ id: row.id, kind: "player" as const, group: "Players" as const, label: row.playerName, href: `/players/${row.playerSlug}` }];
    if (row.type === "competition" && row.competitionSlug && row.competitionName) return [{ id: row.id, kind: "competition" as const, group: "Competitions" as const, label: row.competitionName, href: `/competitions/${row.competitionSlug}` }];
    if (row.type === "match" && row.matchId && row.home && row.away) return [{ id: row.id, kind: "match" as const, group: "Matches" as const, label: `${row.home} vs ${row.away}`, href: `/matches/${row.matchId}` }];
    return [];
  });
  const coachReady = await favoriteKindReady("coach");
  const stadiumReady = await favoriteKindReady("stadium");
  const extra = coachReady && stadiumReady ? await db.select({
    id: userFavorites.id,
    type: userFavorites.favoriteType,
    coachName: coaches.displayName,
    coachSlug: coaches.slug,
    stadiumName: stadiums.name,
    stadiumSlug: stadiums.slug,
  }).from(userFavorites)
    .leftJoin(coaches, eq(coaches.id, userFavorites.coachId))
    .leftJoin(stadiums, eq(stadiums.id, userFavorites.stadiumId))
    .where(eq(userFavorites.userProfileId, profileId))
    .limit(200) : [];
  for (const row of extra) {
    if (row.type === "coach" && row.coachSlug && row.coachName) listed.push({ id: row.id, kind: "coach", group: "Coaches", label: row.coachName, href: `/coaches/${row.coachSlug}` });
    if (row.type === "stadium" && row.stadiumSlug && row.stadiumName) listed.push({ id: row.id, kind: "stadium", group: "Stadiums", label: row.stadiumName, href: `/stadiums/${row.stadiumSlug}` });
  }
  return listed;
}

export async function isFavorite(profileId: string, kind: FavoriteKind, entityId: string) {
  const db = getDb();
  const column = kind === "team" ? userFavorites.teamId : kind === "player" ? userFavorites.playerId : kind === "competition" ? userFavorites.competitionId : kind === "match" ? userFavorites.matchId : kind === "coach" ? userFavorites.coachId : userFavorites.stadiumId;
  const rows = await db.select({ id: userFavorites.id }).from(userFavorites).where(and(eq(userFavorites.userProfileId, profileId), eq(userFavorites.favoriteType, kind), eq(column, entityId))).limit(1);
  return rows[0]?.id ?? null;
}

async function existingFavorite(sql: SquadSql, profileId: string, kind: FavoriteKind, entityId: string) {
  if (kind === "team") return sql<{ id: string }[]>`select id::text from app.user_favorites where user_profile_id = ${profileId}::uuid and team_id = ${entityId}::uuid limit 1`;
  if (kind === "player") return sql<{ id: string }[]>`select id::text from app.user_favorites where user_profile_id = ${profileId}::uuid and player_id = ${entityId}::uuid limit 1`;
  if (kind === "competition") return sql<{ id: string }[]>`select id::text from app.user_favorites where user_profile_id = ${profileId}::uuid and competition_id = ${entityId}::uuid limit 1`;
  if (kind === "coach") return sql<{ id: string }[]>`select id::text from app.user_favorites where user_profile_id = ${profileId}::uuid and coach_id = ${entityId}::uuid limit 1`;
  if (kind === "stadium") return sql<{ id: string }[]>`select id::text from app.user_favorites where user_profile_id = ${profileId}::uuid and stadium_id = ${entityId}::uuid limit 1`;
  return sql<{ id: string }[]>`select id::text from app.user_favorites where user_profile_id = ${profileId}::uuid and match_id = ${entityId}::uuid limit 1`;
}

async function entityExists(sql: SquadSql, kind: FavoriteKind, entityId: string) {
  const rows = kind === "team"
    ? await sql<{ id: string }[]>`select id::text from core.teams where id = ${entityId}::uuid limit 1`
    : kind === "player"
      ? await sql<{ id: string }[]>`select id::text from core.players where id = ${entityId}::uuid limit 1`
      : kind === "competition"
        ? await sql<{ id: string }[]>`select id::text from core.competitions where id = ${entityId}::uuid limit 1`
        : kind === "coach"
          ? await sql<{ id: string }[]>`select id::text from core.coaches where id = ${entityId}::uuid limit 1`
          : kind === "stadium"
            ? await sql<{ id: string }[]>`select id::text from core.stadiums where id = ${entityId}::uuid limit 1`
            : await sql<{ id: string }[]>`select id::text from matches.matches where id = ${entityId}::uuid limit 1`;
  return Boolean(rows[0]);
}

export async function insertOwnedFavorite(sql: SquadSql, profileId: string, kind: FavoriteKind, entityId: string) {
  if (!await entityExists(sql, kind, entityId)) throw new Error("Unknown entity");
  if ((await existingFavorite(sql, profileId, kind, entityId))[0]) return "duplicate" as const;
  try {
    if (kind === "team") await sql`insert into app.user_favorites (user_profile_id, favorite_type, team_id) values (${profileId}::uuid, 'team', ${entityId}::uuid)`;
    else if (kind === "player") await sql`insert into app.user_favorites (user_profile_id, favorite_type, player_id) values (${profileId}::uuid, 'player', ${entityId}::uuid)`;
    else if (kind === "competition") await sql`insert into app.user_favorites (user_profile_id, favorite_type, competition_id) values (${profileId}::uuid, 'competition', ${entityId}::uuid)`;
    else if (kind === "coach") await sql`insert into app.user_favorites (user_profile_id, favorite_type, coach_id) values (${profileId}::uuid, 'coach', ${entityId}::uuid)`;
    else if (kind === "stadium") await sql`insert into app.user_favorites (user_profile_id, favorite_type, stadium_id) values (${profileId}::uuid, 'stadium', ${entityId}::uuid)`;
    else await sql`insert into app.user_favorites (user_profile_id, favorite_type, match_id) values (${profileId}::uuid, 'match', ${entityId}::uuid)`;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") return "duplicate" as const;
    throw error;
  }
  return "created" as const;
}

export async function deleteOwnedFavorite(sql: SquadSql, profileId: string, favoriteId: string) {
  const rows = await sql<{ id: string }[]>`delete from app.user_favorites where id = ${favoriteId}::uuid and user_profile_id = ${profileId}::uuid returning id::text`;
  return Boolean(rows[0]);
}

export async function withFavoriteSql<T>(fn: (sql: SquadSql) => Promise<T>) {
  const sql = postgres(getDirectDatabaseUrl(), { max: 1, idle_timeout: 5, connect_timeout: 20, onnotice: () => undefined });
  try {
    return await sql.begin((tx) => fn(tx));
  } finally {
    await sql.end({ timeout: 5 });
  }
}
