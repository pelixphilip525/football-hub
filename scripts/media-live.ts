import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import type postgres from "postgres";
import { assertCollectGates } from "../src/lib/media/collection/gates";
import { runCollection, type CollectDeps, type CollectItem, type PersistedMedia } from "../src/lib/media/collection/run";
import type { CollectionCategory, CollectionCheckpoint } from "../src/lib/media/collection/engine";
import { parseCommonsImageInfo, MAX_RETRIEVAL_BYTES } from "../src/lib/media/thumbnail";
import { readBoundedBody } from "../src/lib/media/security";
import { uploadObject } from "../src/lib/storage/upload";
import { headObject } from "../src/lib/storage/retrieve";

const OPS = join(process.cwd(), "docs", "ops");

export async function readCollectGates() {
  const backup = JSON.parse(await readFile(join(OPS, "phase65b1-backup-evidence.json"), "utf8").catch(() => "null")) as { backupRecoverable?: boolean } | null;
  const capacity = JSON.parse(await readFile(join(OPS, "phase65b1-capacity-evidence.json"), "utf8").catch(() => "null")) as { productionAllowed?: boolean; projection?: { accepted?: boolean } } | null;
  const inventory = JSON.parse(await readFile(join(OPS, "phase65b1-inventory-reconciliation.json"), "utf8").catch(() => "null")) as { reconciled?: boolean } | null;
  return assertCollectGates({
    token: process.env.OWNER_MEDIA_COLLECT_APPROVAL?.trim() ?? null,
    backupRecoverable: backup?.backupRecoverable === true,
    capacityAllowed: capacity?.productionAllowed === true && capacity.projection?.accepted === true,
    inventoryReconciled: inventory?.reconciled === true,
  });
}

export async function loadEligible(sql: postgres.Sql, categories: CollectionCategory[]) {
  const items: CollectItem[] = [];
  if (categories.includes("players")) items.push(...await people(sql, "players", "core.players", "portrait"));
  if (categories.includes("coaches")) items.push(...await people(sql, "coaches", "core.coaches", "portrait"));
  if (categories.includes("national-teams")) items.push(...await teams(sql, "national-teams", "national", "emblem"));
  if (categories.includes("clubs")) items.push(...await teams(sql, "clubs", "club", "crest"));
  if (categories.includes("stadiums")) {
    const rows = await sql<Array<{ entity_id: string; name: string; qid: string }>>`
      select s.entity_id::text as entity_id, s.name, e.external_id as qid
      from core.stadiums s
      join ingestion.external_entity_ids e on e.canonical_entity_id = s.entity_id and e.provider_code = 'wikidata'
      where not exists (select 1 from core.entity_media em where em.entity_id = s.entity_id and em.role = 'photo')
    `;
    items.push(...rows.map((row) => item("stadiums", row)));
  }
  if (categories.includes("competitions")) {
    const rows = await sql<Array<{ entity_id: string; name: string; qid: string }>>`
      select c.entity_id::text as entity_id, c.name, e.external_id as qid
      from core.competitions c
      join ingestion.external_entity_ids e on e.canonical_entity_id = c.entity_id and e.provider_code = 'wikidata'
      where not exists (select 1 from core.entity_media em where em.entity_id = c.entity_id and em.role = 'crest')
    `;
    items.push(...rows.map((row) => item("competitions", row)));
  }
  const extra = JSON.parse(await readFile(join(OPS, "media-extra-manifest.json"), "utf8").catch(() => "{\"flags\":[],\"trophies\":[],\"history\":[]}")) as {
    flags?: Array<{ entityId: string; fileTitle: string; name?: string }>;
    trophies?: Array<{ entityId: string; fileTitle: string; name?: string }>;
    history?: Array<{ entityId: string; fileTitle: string; name?: string }>;
  };
  const listed = (category: "flags" | "trophies" | "history", rows: Array<{ entityId: string; fileTitle: string; name?: string }> | undefined) => {
    if (!categories.includes(category)) return;
    items.push(...(rows ?? []).map((row) => ({ category, entityId: row.entityId, name: row.name ?? row.fileTitle, qid: null, fileTitle: row.fileTitle })));
  };
  listed("flags", extra.flags);
  listed("trophies", extra.trophies);
  listed("history", extra.history);
  return items;
}

function item(category: CollectionCategory, row: { entity_id: string; name: string; qid: string }): CollectItem {
  return { category, entityId: row.entity_id, name: row.name, qid: row.qid, fileTitle: null };
}

async function people(sql: postgres.Sql, category: "players" | "coaches", table: "core.players" | "core.coaches", role: string) {
  const rows = table === "core.players"
    ? await sql<Array<{ entity_id: string; name: string; qid: string }>>`
        select p.entity_id::text as entity_id, p.full_name as name, e.external_id as qid
        from core.players p
        join ingestion.external_entity_ids e on e.canonical_entity_id = p.entity_id and e.provider_code = 'wikidata' and e.entity_kind = 'player'
        where not exists (select 1 from core.entity_media em where em.entity_id = p.entity_id and em.role = ${role})
      `
    : await sql<Array<{ entity_id: string; name: string; qid: string }>>`
        select p.entity_id::text as entity_id, p.full_name as name, e.external_id as qid
        from core.coaches p
        join ingestion.external_entity_ids e on e.canonical_entity_id = p.entity_id and e.provider_code = 'wikidata' and e.entity_kind = 'coach'
        where not exists (select 1 from core.entity_media em where em.entity_id = p.entity_id and em.role = ${role})
      `;
  return rows.map((row) => item(category, row));
}

async function teams(sql: postgres.Sql, category: "national-teams" | "clubs", kind: "national" | "club", role: string) {
  const rows = await sql<Array<{ entity_id: string; name: string; qid: string }>>`
    select t.entity_id::text as entity_id, t.name, e.external_id as qid
    from core.teams t
    join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id and e.provider_code = 'wikidata'
    where t.team_kind = ${kind}
      and not exists (select 1 from core.entity_media em where em.entity_id = t.entity_id and em.role = ${role})
  `;
  return rows.map((row) => item(category, row));
}

export function liveDeps(sql: postgres.Sql): CollectDeps {
  return {
    async lookupFile(qid) {
      if (!/^Q\d+$/.test(qid)) return null;
      const response = await executeHttp({
        providerCode: "wikidata",
        path: "sparql",
        query: { query: `SELECT ?image WHERE { wd:${qid} wdt:P18 ?image } LIMIT 1`, format: "json" },
        timeoutMs: 45_000,
        maxBytes: 1_000_000,
      });
      const binding = (response.json as { results?: { bindings?: Array<{ image?: { value?: string } }> } }).results?.bindings?.[0];
      const value = binding?.image?.value;
      if (!value) return null;
      const name = decodeURIComponent(value.split("/").pop() ?? "");
      return name ? (name.startsWith("File:") ? name : `File:${name}`) : null;
    },
    async imageInfo(fileTitle) {
      const response = await executeHttp({
        providerCode: "wikimedia_commons",
        path: "w/api.php",
        query: { action: "query", format: "json", prop: "imageinfo", iiprop: "url|size|sha1|mime|extmetadata", iiurlwidth: "512", iiurlheight: "512", titles: fileTitle.replace(/ /g, "_") },
      });
      const pages = (response.json as { query?: { pages?: Record<string, { title?: string; imageinfo?: Array<Record<string, unknown>> }> } }).query?.pages ?? {};
      return parseCommonsImageInfo(Object.values(pages)[0] ?? null);
    },
    async download(url) {
      const response = await fetch(url, { redirect: "manual", headers: { "User-Agent": "FootballHub/0.1 (media collector)" }, signal: AbortSignal.timeout(30_000) });
      if (response.status >= 300) throw new Error("unsafe_redirect");
      return readBoundedBody(response.body, MAX_RETRIEVAL_BYTES);
    },
    async alreadyLinked(entityId) {
      const rows = await sql<{ n: number }[]>`select count(*)::int as n from core.entity_media where entity_id = ${entityId}::uuid`;
      return Number(rows[0]?.n) > 0;
    },
    async objectExists(key) {
      const head = await headObject("media", key).catch(() => null);
      return Boolean(head);
    },
    async upload(key, bytes, contentType) {
      await uploadObject({ kind: "media", key, body: bytes, contentType, cacheControl: "public, max-age=31536000, immutable" });
    },
    async persist(row: PersistedMedia) {
      await sql.begin(async (tx) => {
        const existing = await tx<{ id: string }[]>`select id::text as id from core.media_assets where bucket_kind = 'media' and object_key = ${row.key}`;
        const id = existing[0]?.id ?? (await tx<{ id: string }[]>`
          insert into core.media_assets (
            bucket_kind, object_key, media_category, mime_type, byte_size, width, height,
            content_hash, source_url, license, attribution, source_provider, verified_at
          ) values (
            'media', ${row.key}, ${row.category}, ${row.mimeType}, ${row.bytes}, ${row.width}, ${row.height}, ${row.hash},
            ${row.sourceUrl}, ${row.license}, ${row.attribution}, 'wikimedia_commons', now()
          ) returning id::text as id
        `)[0]?.id;
        if (!id) throw new Error("media row missing");
        await tx`
          insert into core.entity_media (entity_id, media_asset_id, role, sort_order)
          values (${row.entityId}::uuid, ${id}::uuid, ${row.role}, 0)
          on conflict (entity_id, media_asset_id, role) do nothing
        `;
        await tx`
          insert into ingestion.source_provenance (canonical_entity_id, record_kind, record_id, provider_code, fetched_at, content_hash, payload)
          select ${row.entityId}::uuid, 'media_asset', ${id}, 'wikimedia_commons', now(), ${row.hash}, ${tx.json(row.payload)}
          where not exists (
            select 1 from ingestion.source_provenance
            where record_kind = 'media_asset' and record_id = ${id} and content_hash = ${row.hash}
          )
        `;
      });
    },
  };
}

export async function executeCollection(input: {
  sql: postgres.Sql;
  items: CollectItem[];
  checkpoint: CollectionCheckpoint;
  limits: { requests: number; uploadBytes: number };
  concurrency: number;
}) {
  return runCollection({ ...input, deps: liveDeps(input.sql) });
}
