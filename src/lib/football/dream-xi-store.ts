import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import postgres from "postgres";
import { getDb } from "@/lib/db/client";
import { getDirectDatabaseUrl } from "@/lib/db/urls";
import { countries, playerNationalities, playerPositions, playerSeasonMemberships, players, teams } from "@/lib/db/schema";
import { storedMediaAsset } from "@/lib/media/delivery";
import type { MediaAssetDto } from "@/lib/media/read-models";
import { FORMATIONS, type FormationId, type SquadDraft } from "@/lib/football/dream-xi";

export type SquadSql = postgres.Sql | postgres.TransactionSql;

export type DreamPlayer = {
  id: string;
  slug: string;
  name: string;
  position: string | null;
  country: string | null;
  club: string | null;
  asset: MediaAssetDto | null;
};

export type DreamPick = DreamPlayer & { slot: string; captain: boolean };

export type DreamSquad = {
  id: string;
  name: string;
  formation: FormationId;
  description: string;
  isPublic: boolean;
  ownerId: string;
  picks: DreamPick[];
};

async function hasColumn(sql: SquadSql, schema: string, table: string, column: string) {
  const rows = await sql<{ ok: boolean }[]>`
    select exists (
      select 1 from information_schema.columns
      where table_schema = ${schema} and table_name = ${table} and column_name = ${column}
    ) as ok
  `;
  return rows[0]?.ok === true;
}

const PAGE = 12;

function portrait(row: { entityId: string; assetId: string | null; license: string | null; attribution: string | null; contentHash: string | null; mimeType: string | null; width: number | null; height: number | null; verifiedAt: Date | string | null }) {
  const verifiedAt = row.verifiedAt instanceof Date ? row.verifiedAt : row.verifiedAt ? new Date(row.verifiedAt) : null;
  return storedMediaAsset({ ...row, verifiedAt, assetType: "player_photo" });
}

export async function searchDreamPlayers(input: { q: string | null; position: string | null; countryId: string | null; clubId: string | null; page: number }) {
  const db = getDb();
  const filters = [eq(players.isArchived, false)];
  const term = input.q?.slice(0, 80).replace(/[%_]/g, "").trim();
  if (term) filters.push(or(ilike(players.displayName, `%${term}%`), ilike(players.fullName, `%${term}%`))!);
  if (input.position && /^[a-z0-9_ -]{1,40}$/i.test(input.position)) {
    filters.push(sql`exists (select 1 from core.player_positions p where p.player_id = core.players.id and p.position_code = ${input.position})`);
  }
  if (input.countryId && /^[0-9a-f-]{36}$/i.test(input.countryId)) {
    filters.push(sql`exists (select 1 from core.player_nationalities n where n.player_id = core.players.id and n.country_id = ${input.countryId}::uuid)`);
  }
  if (input.clubId && /^[0-9a-f-]{36}$/i.test(input.clubId)) {
    filters.push(sql`exists (select 1 from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = core.players.id and m.team_id = ${input.clubId}::uuid and t.team_kind = 'club')`);
  }
  const where = and(...filters);
  const page = Math.max(1, input.page);
  const rows = await db.select({
    id: players.id,
    entityId: players.entityId,
    slug: players.slug,
    name: players.displayName,
    position: sql<string | null>`(select position_code from core.player_positions where player_id = core.players.id order by is_primary desc, position_code limit 1)`,
    country: sql<string | null>`(select c.name from core.player_nationalities n join core.countries c on c.id = n.country_id where n.player_id = core.players.id order by n.is_primary desc, c.name limit 1)`,
    club: sql<string | null>`(select t.name from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = core.players.id and t.team_kind = 'club' order by m.start_date desc limit 1)`,
    assetId: sql<string | null>`(select a.id::text from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    license: sql<string | null>`(select a.license from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    attribution: sql<string | null>`(select a.attribution from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    contentHash: sql<string | null>`(select a.content_hash from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    mimeType: sql<string | null>`(select a.mime_type from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    width: sql<number | null>`(select a.width from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    height: sql<number | null>`(select a.height from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    verifiedAt: sql<Date | null>`(select a.verified_at from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
  }).from(players).where(where).orderBy(asc(players.displayName), asc(players.slug)).limit(PAGE + 1).offset((page - 1) * PAGE);
  return {
    players: rows.slice(0, PAGE).map((row) => ({
      id: row.id, slug: row.slug, name: row.name, position: row.position, country: row.country, club: row.club, asset: portrait(row),
    })),
    page,
    hasNext: rows.length > PAGE,
  };
}

export async function loadDreamFilters() {
  const db = getDb();
  const [positions, countryRows, clubs] = await Promise.all([
    db.select({ code: playerPositions.positionCode }).from(playerPositions).groupBy(playerPositions.positionCode).orderBy(asc(playerPositions.positionCode)),
    db.select({ id: countries.id, name: countries.name }).from(playerNationalities).innerJoin(countries, eq(countries.id, playerNationalities.countryId)).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ id: teams.id, name: teams.name }).from(playerSeasonMemberships).innerJoin(teams, eq(teams.id, playerSeasonMemberships.teamId)).where(eq(teams.teamKind, "club")).groupBy(teams.id, teams.name).orderBy(asc(teams.name)),
  ]);
  return { positions: positions.map((row) => row.code), countries: countryRows, clubs };
}

export async function loadDreamPlayerBySlug(slug: string): Promise<DreamPlayer | null> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const db = getDb();
  const rows = await db.select({
    id: players.id, entityId: players.entityId, slug: players.slug, name: players.displayName,
    position: sql<string | null>`(select position_code from core.player_positions where player_id = core.players.id order by is_primary desc, position_code limit 1)`,
    country: sql<string | null>`(select c.name from core.player_nationalities n join core.countries c on c.id = n.country_id where n.player_id = core.players.id order by n.is_primary desc, c.name limit 1)`,
    club: sql<string | null>`(select t.name from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = core.players.id and t.team_kind = 'club' order by m.start_date desc limit 1)`,
    assetId: sql<string | null>`(select a.id::text from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    license: sql<string | null>`(select a.license from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    attribution: sql<string | null>`(select a.attribution from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    contentHash: sql<string | null>`(select a.content_hash from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    mimeType: sql<string | null>`(select a.mime_type from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    width: sql<number | null>`(select a.width from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    height: sql<number | null>`(select a.height from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
    verifiedAt: sql<Date | null>`(select a.verified_at from core.entity_media em join core.media_assets a on a.id = em.media_asset_id where em.entity_id = core.players.entity_id and em.role = 'portrait' limit 1)`,
  }).from(players).where(and(eq(players.slug, slug), eq(players.isArchived, false))).limit(1);
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, slug: row.slug, name: row.name, position: row.position, country: row.country, club: row.club, asset: portrait(row) };
}

export async function withSquadSql<T>(fn: (sql: SquadSql) => Promise<T>) {
  const sql = postgres(getDirectDatabaseUrl(), { max: 1, idle_timeout: 5, connect_timeout: 20, onnotice: () => undefined });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function picksFor(sql: SquadSql, squadId: string): Promise<DreamPick[]> {
  const rows = await sql<Array<{ player_id: string; slot: string; sort_order: number; slug: string; name: string; position: string | null; country: string | null; club: string | null; entity_id: string; asset_id: string | null; license: string | null; attribution: string | null; content_hash: string | null; mime_type: string | null; width: number | null; height: number | null; verified_at: Date | null }>>`
    select p.player_id::text, p.slot, p.sort_order, pl.slug, pl.display_name as name, pl.entity_id::text,
      (select position_code from core.player_positions where player_id = pl.id order by is_primary desc, position_code limit 1) as position,
      (select c.name from core.player_nationalities n join core.countries c on c.id = n.country_id where n.player_id = pl.id order by n.is_primary desc, c.name limit 1) as country,
      (select t.name from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = pl.id and t.team_kind = 'club' order by m.start_date desc limit 1) as club,
      a.id::text as asset_id, a.license, a.attribution, a.content_hash, a.mime_type, a.width, a.height, a.verified_at
    from app.dream_xi_picks p
    join core.players pl on pl.id = p.player_id
    left join core.entity_media em on em.entity_id = pl.entity_id and em.role = 'portrait'
    left join core.media_assets a on a.id = em.media_asset_id
    where p.squad_id = ${squadId}::uuid
  `;
  return rows.map((row) => ({
    id: row.player_id,
    slug: row.slug,
    name: row.name,
    position: row.position,
    country: row.country,
    club: row.club,
    slot: row.slot,
    captain: row.sort_order === 1,
    asset: portrait({ entityId: row.entity_id, assetId: row.asset_id, license: row.license, attribution: row.attribution, contentHash: row.content_hash, mimeType: row.mime_type, width: row.width, height: row.height, verifiedAt: row.verified_at }),
  }));
}

export async function listOwnedSquads(sql: SquadSql, profileId: string) {
  return sql<Array<{ id: string; name: string; formation: string | null; is_public: boolean }>>`
    select id::text, name, formation, is_public from app.dream_xi_squads
    where user_profile_id = ${profileId}::uuid
    order by updated_at desc
    limit 50
  `;
}

export async function readVisibleSquad(sql: SquadSql, squadId: string, viewerId: string | null): Promise<DreamSquad | null> {
  if (!/^[0-9a-f-]{36}$/i.test(squadId)) return null;
  const descriptionColumn = await hasColumn(sql, "app", "dream_xi_squads", "description");
  const rows = viewerId
    ? await sql<Array<{ id: string; name: string; formation: string | null; is_public: boolean; owner_id: string; description: string | null }>>`
        select id::text, name, formation, is_public, user_profile_id::text as owner_id,
          ${descriptionColumn ? sql`description` : sql`null::text as description`}
        from app.dream_xi_squads
        where id = ${squadId}::uuid and (is_public = true or user_profile_id = ${viewerId}::uuid)
        limit 1
      `
    : await sql<Array<{ id: string; name: string; formation: string | null; is_public: boolean; owner_id: string; description: string | null }>>`
        select id::text, name, formation, is_public, user_profile_id::text as owner_id,
          ${descriptionColumn ? sql`description` : sql`null::text as description`}
        from app.dream_xi_squads
        where id = ${squadId}::uuid and is_public = true
        limit 1
      `;
  const row = rows[0];
  if (!row || !row.formation || !(row.formation in FORMATIONS)) return null;
  return {
    id: row.id,
    name: row.name,
    formation: row.formation as FormationId,
    description: row.description ?? "",
    isPublic: row.is_public,
    ownerId: row.owner_id,
    picks: await picksFor(sql, row.id),
  };
}

async function assertPlayers(sql: SquadSql, ids: string[]) {
  if (ids.length === 0) return;
  const rows = await sql<Array<{ id: string }>>`select id::text from core.players where is_archived = false and id in ${sql(ids)}`;
  if (rows.length !== new Set(ids).size) throw new Error("Unknown player");
}

async function writePicks(sql: SquadSql, squadId: string, draft: SquadDraft) {
  await sql`delete from app.dream_xi_picks where squad_id = ${squadId}::uuid`;
  for (const pick of draft.picks) {
    await sql`
      insert into app.dream_xi_picks (squad_id, player_id, slot, sort_order)
      values (${squadId}::uuid, ${pick.playerId}::uuid, ${pick.slot}, ${pick.playerId === draft.captainPlayerId ? 1 : 0})
    `;
  }
}

export async function saveOwnedSquad(sql: SquadSql, profileId: string, draft: SquadDraft, squadId?: string) {
  await assertPlayers(sql, draft.picks.map((pick) => pick.playerId));
  const descriptionColumn = await hasColumn(sql, "app", "dream_xi_squads", "description");
  const description = draft.description?.trim() || null;
  if (!squadId) {
    const inserted = descriptionColumn
      ? await sql<Array<{ id: string }>>`
          insert into app.dream_xi_squads (user_profile_id, name, formation, is_public, description)
          values (${profileId}::uuid, ${draft.name}, ${draft.formation}, ${draft.isPublic}, ${description})
          returning id::text
        `
      : await sql<Array<{ id: string }>>`
          insert into app.dream_xi_squads (user_profile_id, name, formation, is_public)
          values (${profileId}::uuid, ${draft.name}, ${draft.formation}, ${draft.isPublic})
          returning id::text
        `;
    const id = inserted[0]?.id;
    if (!id) throw new Error("Squad was not saved");
    await writePicks(sql, id, draft);
    return { id, descriptionStored: descriptionColumn };
  }
  const updated = descriptionColumn
    ? await sql<Array<{ id: string }>>`
        update app.dream_xi_squads
        set name = ${draft.name}, formation = ${draft.formation}, is_public = ${draft.isPublic}, description = ${description}, updated_at = now()
        where id = ${squadId}::uuid and user_profile_id = ${profileId}::uuid
        returning id::text
      `
    : await sql<Array<{ id: string }>>`
        update app.dream_xi_squads
        set name = ${draft.name}, formation = ${draft.formation}, is_public = ${draft.isPublic}, updated_at = now()
        where id = ${squadId}::uuid and user_profile_id = ${profileId}::uuid
        returning id::text
      `;
  if (!updated[0]) throw new Error("Forbidden");
  await writePicks(sql, squadId, draft);
  return { id: squadId, descriptionStored: descriptionColumn };
}

export async function deleteOwnedSquad(sql: SquadSql, profileId: string, squadId: string) {
  const rows = await sql<Array<{ id: string }>>`
    delete from app.dream_xi_squads
    where id = ${squadId}::uuid and user_profile_id = ${profileId}::uuid
    returning id::text
  `;
  return Boolean(rows[0]);
}

export async function duplicateVisibleSquad(sql: SquadSql, profileId: string, squadId: string) {
  const source = await readVisibleSquad(sql, squadId, profileId);
  if (!source) return null;
  const draft: SquadDraft = {
    name: `${source.name} copy`.slice(0, 80),
    formation: source.formation,
    isPublic: false,
    captainPlayerId: source.picks.find((pick) => pick.captain)?.id ?? null,
    description: source.description,
    picks: source.picks.map((pick) => ({ playerId: pick.id, slot: pick.slot })),
  };
  const saved = await saveOwnedSquad(sql, profileId, draft);
  return saved.id;
}
