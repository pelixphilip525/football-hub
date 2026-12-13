import { neon } from "@neondatabase/serverless";
import { getPooledDatabaseUrl } from "@/lib/db/urls";
import { MEDIA_CATEGORIES, assetPresentation, mediaPage } from "@/lib/admin/media-library";

export async function loadMediaLibrary(query: Record<string, string | undefined>) {
  const page = mediaPage(Number(query.page));
  const category = MEDIA_CATEGORIES.includes(query.category as (typeof MEDIA_CATEGORIES)[number]) ? query.category! : null;
  const q = (query.q ?? "").trim().slice(0, 80).replace(/[%_]/g, "");
  const sql = neon(getPooledDatabaseUrl());
  const pattern = q ? `%${q}%` : null;
  const rows = await sql`
    select id::text as id, media_category, license, attribution, content_hash, mime_type,
      byte_size, width, height, verified_at::text as verified_at, source_url, source_provider, author, license_url
    from core.media_assets
    where (${category}::text is null or media_category = ${category})
      and (${pattern}::text is null or attribution ilike ${pattern} or media_category ilike ${pattern})
    order by created_at desc
    limit ${page.limit} offset ${page.offset}
  ` as { id: string; media_category: string; license: string | null; attribution: string | null; content_hash: string | null; mime_type: string | null; byte_size: number | null; width: number | null; height: number | null; verified_at: string | null; source_url: string | null; source_provider: string | null; author: string | null; license_url: string | null }[];
  const totals = await sql`
    select media_category as category, count(*)::int as count
    from core.media_assets
    group by media_category
    order by media_category
  ` as { category: string; count: number }[];
  const links = await sql`
    select
      (select count(*)::int from core.teams t where t.team_kind = 'club' and t.is_archived = false and exists (
        select 1 from core.entity_media em where em.entity_id = t.entity_id)) as clubs,
      (select count(*)::int from core.teams t where t.team_kind = 'national' and t.is_archived = false and exists (
        select 1 from core.entity_media em where em.entity_id = t.entity_id)) as nations,
      (select count(*)::int from core.players p where p.is_archived = false and exists (
        select 1 from core.entity_media em where em.entity_id = p.entity_id)) as players,
      (select count(*)::int from core.coaches c where c.is_archived = false and exists (
        select 1 from core.entity_media em where em.entity_id = c.entity_id)) as coaches,
      (select count(*)::int from core.stadiums s where s.is_archived = false and exists (
        select 1 from core.entity_media em where em.entity_id = s.entity_id)) as stadiums,
      (select count(*)::int from core.competitions c where c.is_archived = false and exists (
        select 1 from core.entity_media em where em.entity_id = c.entity_id)) as competitions
  ` as Record<string, number>[];
  const link = links[0] ?? {};
  return {
    page,
    assets: rows.map((row) => assetPresentation({
      id: row.id,
      category: row.media_category,
      license: row.license,
      attribution: row.attribution,
      contentHash: row.content_hash,
      mimeType: row.mime_type,
      byteSize: row.byte_size,
      width: row.width,
      height: row.height,
      verifiedAt: row.verified_at,
      sourceUrl: row.source_url,
      sourceProvider: row.source_provider,
      author: row.author,
      licenseUrl: row.license_url,
    })),
    categories: MEDIA_CATEGORIES.map((item) => ({
      category: item,
      count: Number(totals.find((row) => row.category === item)?.count ?? 0),
    })),
    storedCategories: totals.map((row) => ({ category: row.category, count: Number(row.count) })),
    linked: {
      clubs: Number(link.clubs ?? 0),
      nations: Number(link.nations ?? 0),
      players: Number(link.players ?? 0),
      coaches: Number(link.coaches ?? 0),
      stadiums: Number(link.stadiums ?? 0),
      competitions: Number(link.competitions ?? 0),
    },
  };
}

export async function loadMediaAsset(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select id::text as id, media_category, license, attribution, content_hash, mime_type,
      byte_size, width, height, verified_at::text as verified_at, source_url, source_provider, author, license_url
    from core.media_assets where id = ${id}::uuid limit 1
  ` as { id: string; media_category: string; license: string | null; attribution: string | null; content_hash: string | null; mime_type: string | null; byte_size: number | null; width: number | null; height: number | null; verified_at: string | null; source_url: string | null; source_provider: string | null; author: string | null; license_url: string | null }[];
  const row = rows[0];
  if (!row) return null;
  const links = await sql`
    select entity_id::text as entity_id, role from core.entity_media where media_asset_id = ${id}::uuid limit 20
  ` as { entity_id: string; role: string }[];
  return { asset: assetPresentation({
    id: row.id,
    category: row.media_category,
    license: row.license,
    attribution: row.attribution,
    contentHash: row.content_hash,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    width: row.width,
    height: row.height,
    verifiedAt: row.verified_at,
    sourceUrl: row.source_url,
    sourceProvider: row.source_provider,
    author: row.author,
    licenseUrl: row.license_url,
  }), links };
}

export async function loadMediaResumeCount() {
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`select count(*)::int as n from ingestion.sync_checkpoints where workload = 'media_metadata_sync'` as { n: number }[];
  return Number(rows[0]?.n ?? 0);
}
