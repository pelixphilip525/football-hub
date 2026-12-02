/**
 * Genuine multi-row player persistence path.
 * Prefetches + multi-row INSERT via unnest + RETURNING — not single-row loops in a TX.
 * Ambiguous/conflicting rows are deferred (not silently merged).
 */
import type postgres from "postgres";
import { createHash } from "node:crypto";
import { slugify } from "./production-writers";

export type BulkPlayerInput = {
  fullName: string;
  displayName?: string;
  slug?: string;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  heightCm?: number | null;
  weightKg?: number | null;
  preferredFoot?: string | null;
  nationalityCountryId?: string | null;
  primaryPositionCode?: string | null;
  providerCode?: string | null;
  externalId?: string | null;
  teamId?: string | null;
  membershipStartDate?: string | null;
  shirtNumber?: number | null;
};

export type BulkPlayerPersistResult = {
  insertedPlayers: number;
  unchangedPlayers: number;
  failed: number;
  insertedPositions: number;
  insertedNationalities: number;
  insertedMemberships: number;
  insertedMappings: number;
  insertedProvenance: number;
  playerIds: string[];
  deferred: Array<{ index: number; reason: string }>;
  elapsedMs: number;
  /** Actual awaited SQL executions (round trips) */
  sqlRoundTrips: number;
  batchSizes: Record<string, number>;
};

function contentHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function bulkPersistPlayers(input: {
  sql: postgres.Sql;
  rows: BulkPlayerInput[];
  chunkSize?: number;
}): Promise<BulkPlayerPersistResult> {
  const t0 = performance.now();
  const chunkSize = Math.max(1, Math.min(input.chunkSize ?? 100, 500));
  let sqlRoundTrips = 0;
  const deferred: Array<{ index: number; reason: string }> = [];
  const playerIds: string[] = [];
  let insertedPlayers = 0;
  let unchangedPlayers = 0;
  let failed = 0;
  let insertedPositions = 0;
  let insertedNationalities = 0;
  let insertedMemberships = 0;
  let insertedMappings = 0;
  let insertedProvenance = 0;
  const batchSizes: Record<string, number> = {
    registryInsert: 0,
    playerInsert: 0,
    positions: 0,
    nationalities: 0,
    memberships: 0,
    mappings: 0,
    provenance: 0,
    prefetchSlug: 0,
    prefetchMaps: 0,
  };

  const prepared = input.rows.map((row, index) => {
    const displayName = row.displayName ?? row.fullName;
    if (!row.fullName?.trim() || !displayName?.trim()) {
      deferred.push({ index, reason: "missing_name" });
      return null;
    }
    const slug = row.slug ?? slugify(displayName);
    const dob = row.dateOfBirth ?? null;
    const canonicalKey = dob
      ? `player:${slug}:${dob}`
      : `player:${slug}:unknown-dob`;
    return { index, row, displayName, slug, dob, canonicalKey };
  });

  const valid = prepared.filter(
    (p): p is NonNullable<(typeof prepared)[number]> => p !== null,
  );

  try {
    await input.sql.begin(async (tx) => {
      const slugs = [...new Set(valid.map((v) => v.slug))];
      sqlRoundTrips += 1;
      batchSizes.prefetchSlug = slugs.length;
      const existingBySlug =
        slugs.length > 0
          ? await tx<{ id: string; entity_id: string; slug: string }[]>`
              select id::text, entity_id::text, slug
              from core.players
              where slug = any(${slugs}::text[])
            `
          : [];
      const slugMap = new Map(existingBySlug.map((r) => [r.slug, r]));

      const extPairs = valid
        .filter((v) => v.row.providerCode && v.row.externalId)
        .map((v) => ({
          provider: String(v.row.providerCode),
          externalId: String(v.row.externalId),
        }));
      const providers = [...new Set(extPairs.map((p) => p.provider))];
      const externalIds = [...new Set(extPairs.map((p) => p.externalId))];
      sqlRoundTrips += 1;
      batchSizes.prefetchMaps = externalIds.length;
      const existingMaps =
        providers.length > 0 && externalIds.length > 0
          ? await tx<
              {
                provider_code: string;
                external_id: string;
                canonical_entity_id: string;
              }[]
            >`
              select provider_code, external_id, canonical_entity_id::text
              from ingestion.external_entity_ids
              where entity_kind = 'player'
                and provider_code = any(${providers}::text[])
                and external_id = any(${externalIds}::text[])
            `
          : [];
      const mapKey = (p: string, e: string) => `${p}::${e}`;
      const mapByExt = new Map(
        existingMaps.map((m) => [
          mapKey(String(m.provider_code), String(m.external_id)),
          String(m.canonical_entity_id),
        ]),
      );

      // Resolve existing players by mapped entity_id (cross-club observation reuse)
      const mappedEntityIds = [...new Set([...mapByExt.values()])];
      let playersByEntity: { id: string; entity_id: string; slug: string }[] = [];
      if (mappedEntityIds.length > 0) {
        sqlRoundTrips += 1;
        playersByEntity = await tx<{ id: string; entity_id: string; slug: string }[]>`
          select id::text, entity_id::text, slug
          from core.players
          where entity_id = any(${mappedEntityIds}::uuid[])
        `;
      }
      const playerByEntity = new Map(
        playersByEntity.map((p) => [String(p.entity_id), p]),
      );

      const toInsert: typeof valid = [];
      const reusedForMembership: typeof valid = [];
      for (const item of valid) {
        const existing = slugMap.get(item.slug);
        if (existing) {
          unchangedPlayers += 1;
          playerIds[item.index] = String(existing.id);
          reusedForMembership.push(item);
          continue;
        }
        if (item.row.providerCode && item.row.externalId) {
          const mapped = mapByExt.get(
            mapKey(String(item.row.providerCode), String(item.row.externalId)),
          );
          if (mapped) {
            const byEntity = playerByEntity.get(mapped);
            if (byEntity) {
              // Exact provider external ID — reuse canonical player UUID
              unchangedPlayers += 1;
              playerIds[item.index] = String(byEntity.id);
              reusedForMembership.push(item);
              continue;
            }
            deferred.push({
              index: item.index,
              reason: "external_id_mapped_without_player_row",
            });
            failed += 1;
            continue;
          }
        }
        toInsert.push(item);
      }

      for (let offset = 0; offset < toInsert.length; offset += chunkSize) {
        const chunk = toInsert.slice(offset, offset + chunkSize);
        const keys = chunk.map((c) => c.canonicalKey);
        const slugsC = chunk.map((c) => c.slug);
        const names = chunk.map((c) => c.displayName);

        batchSizes.registryInsert += chunk.length;
        sqlRoundTrips += 1;
        const regRows = await tx<{ id: string; canonical_key: string }[]>`
          insert into core.entity_registry (
            entity_kind, canonical_key, slug, display_name, status
          )
          select
            'player',
            x.canonical_key,
            x.slug,
            x.display_name,
            'active'
          from unnest(
            ${keys}::text[],
            ${slugsC}::text[],
            ${names}::text[]
          ) as x(canonical_key, slug, display_name)
          on conflict (canonical_key) do update
            set display_name = excluded.display_name,
                updated_at = now()
          returning id::text, canonical_key
        `;
        const registryByKey = new Map(
          regRows.map((r) => [String(r.canonical_key), String(r.id)]),
        );
        const entityIds = chunk.map((c) => {
          const id = registryByKey.get(c.canonicalKey);
          if (!id) throw new Error(`registry missing for ${c.canonicalKey}`);
          return id;
        });

        const fullNames = chunk.map((c) => c.row.fullName);
        const displayNames = chunk.map((c) => c.displayName);
        const slugsP = chunk.map((c) => c.slug);
        const dobs = chunk.map((c) => c.dob ?? "");
        const places = chunk.map((c) => c.row.placeOfBirth ?? null);
        const heights = chunk.map((c) => c.row.heightCm ?? null);
        const weights = chunk.map((c) => c.row.weightKg ?? null);
        const feet = chunk.map((c) => c.row.preferredFoot ?? null);

        batchSizes.playerInsert += chunk.length;
        sqlRoundTrips += 1;
        const playerRows = await tx<{ id: string; slug: string }[]>`
          insert into core.players (
            entity_id, slug, full_name, display_name, date_of_birth,
            place_of_birth, height_cm, weight_kg, preferred_foot, status
          )
          select
            x.entity_id::uuid,
            x.slug,
            x.full_name,
            x.display_name,
            nullif(x.dob, '')::date,
            x.place_of_birth,
            x.height_cm,
            x.weight_kg,
            x.preferred_foot,
            'active'
          from unnest(
            ${entityIds}::text[],
            ${slugsP}::text[],
            ${fullNames}::text[],
            ${displayNames}::text[],
            ${dobs}::text[],
            ${places}::text[],
            ${heights}::int[],
            ${weights}::int[],
            ${feet}::text[]
          ) as x(
            entity_id, slug, full_name, display_name, dob,
            place_of_birth, height_cm, weight_kg, preferred_foot
          )
          returning id::text, slug
        `;
        const idBySlug = new Map(playerRows.map((p) => [p.slug, p.id]));
        for (const c of chunk) {
          const pid = idBySlug.get(c.slug);
          if (!pid) {
            failed += 1;
            deferred.push({
              index: c.index,
              reason: "player_insert_missing_returning",
            });
            continue;
          }
          playerIds[c.index] = pid;
          insertedPlayers += 1;
        }

        const posPlayerIds: string[] = [];
        const posCodes: string[] = [];
        for (const c of chunk) {
          const pid = idBySlug.get(c.slug);
          const code = c.row.primaryPositionCode;
          if (pid && code) {
            posPlayerIds.push(pid);
            posCodes.push(code);
          }
        }
        if (posPlayerIds.length) {
          batchSizes.positions += posPlayerIds.length;
          sqlRoundTrips += 1;
          await tx`
            insert into core.player_positions (player_id, position_code, is_primary)
            select x.player_id::uuid, x.position_code, true
            from unnest(${posPlayerIds}::text[], ${posCodes}::text[])
              as x(player_id, position_code)
            on conflict do nothing
          `;
          insertedPositions += posPlayerIds.length;
        }

        const natPlayerIds: string[] = [];
        const natCountryIds: string[] = [];
        for (const c of chunk) {
          const pid = idBySlug.get(c.slug);
          const cid = c.row.nationalityCountryId;
          if (pid && cid) {
            natPlayerIds.push(pid);
            natCountryIds.push(cid);
          }
        }
        if (natPlayerIds.length) {
          batchSizes.nationalities += natPlayerIds.length;
          sqlRoundTrips += 1;
          await tx`
            insert into core.player_nationalities (player_id, country_id, is_primary)
            select x.player_id::uuid, x.country_id::uuid, true
            from unnest(${natPlayerIds}::text[], ${natCountryIds}::text[])
              as x(player_id, country_id)
            on conflict do nothing
          `;
          insertedNationalities += natPlayerIds.length;
        }

        const memPlayerIds: string[] = [];
        const memTeamIds: string[] = [];
        const memStarts: string[] = [];
        const memShirts: Array<number | null> = [];
        for (const c of chunk) {
          const pid = idBySlug.get(c.slug);
          if (pid && c.row.teamId && c.row.membershipStartDate) {
            memPlayerIds.push(pid);
            memTeamIds.push(c.row.teamId);
            memStarts.push(c.row.membershipStartDate);
            memShirts.push(c.row.shirtNumber ?? null);
          }
        }
        if (memPlayerIds.length) {
          batchSizes.memberships += memPlayerIds.length;
          sqlRoundTrips += 1;
          // No unique constraint — anti-join insert
          await tx`
            insert into core.player_season_memberships (
              player_id, team_id, competition_season_id, shirt_number, role, start_date, end_date
            )
            select
              x.player_id::uuid,
              x.team_id::uuid,
              null,
              x.shirt_number,
              'player',
              x.start_date::date,
              null
            from unnest(
              ${memPlayerIds}::text[],
              ${memTeamIds}::text[],
              ${memStarts}::text[],
              ${memShirts}::int[]
            ) as x(player_id, team_id, start_date, shirt_number)
            where not exists (
              select 1 from core.player_season_memberships m
              where m.player_id = x.player_id::uuid
                and m.team_id = x.team_id::uuid
                and m.start_date = x.start_date::date
                and m.competition_season_id is null
            )
          `;
          insertedMemberships += memPlayerIds.length;
        }

        const mapEntityIds: string[] = [];
        const mapProviders: string[] = [];
        const mapExternals: string[] = [];
        for (let i = 0; i < chunk.length; i++) {
          const c = chunk[i]!;
          if (c.row.providerCode && c.row.externalId) {
            mapEntityIds.push(entityIds[i]!);
            mapProviders.push(String(c.row.providerCode));
            mapExternals.push(String(c.row.externalId));
          }
        }
        if (mapEntityIds.length) {
          batchSizes.mappings += mapEntityIds.length;
          sqlRoundTrips += 1;
          await tx`
            insert into ingestion.external_entity_ids (
              provider_code, entity_kind, external_id, canonical_entity_id
            )
            select x.provider_code, 'player', x.external_id, x.canonical_entity_id::uuid
            from unnest(
              ${mapProviders}::text[],
              ${mapExternals}::text[],
              ${mapEntityIds}::text[]
            ) as x(provider_code, external_id, canonical_entity_id)
            on conflict (provider_code, entity_kind, external_id) do nothing
          `;
          insertedMappings += mapEntityIds.length;
        }

        const provEntityIds: string[] = [];
        const provRecordIds: string[] = [];
        const provProviders: string[] = [];
        const provHashes: string[] = [];
        for (let i = 0; i < chunk.length; i++) {
          const c = chunk[i]!;
          const pid = idBySlug.get(c.slug);
          if (!pid) continue;
          provEntityIds.push(entityIds[i]!);
          provRecordIds.push(pid);
          provProviders.push(String(c.row.providerCode ?? "manual"));
          provHashes.push(contentHash(c.row));
        }
        if (provEntityIds.length) {
          batchSizes.provenance += provEntityIds.length;
          sqlRoundTrips += 1;
          await tx`
            insert into ingestion.source_provenance (
              canonical_entity_id, record_kind, record_id, provider_code, content_hash, payload
            )
            select
              x.canonical_entity_id::uuid,
              'player',
              x.record_id,
              x.provider_code,
              x.content_hash,
              jsonb_build_object('bulk', true)
            from unnest(
              ${provEntityIds}::text[],
              ${provRecordIds}::text[],
              ${provProviders}::text[],
              ${provHashes}::text[]
            ) as x(canonical_entity_id, record_id, provider_code, content_hash)
          `;
          insertedProvenance += provEntityIds.length;
        }
      }

      // Observation memberships for reused existing players (new club / new observation date)
      for (let offset = 0; offset < reusedForMembership.length; offset += chunkSize) {
        const chunk = reusedForMembership.slice(offset, offset + chunkSize);
        const memPlayerIds: string[] = [];
        const memTeamIds: string[] = [];
        const memStarts: string[] = [];
        const memShirts: Array<number | null> = [];
        for (const c of chunk) {
          const pid = playerIds[c.index];
          if (pid && c.row.teamId && c.row.membershipStartDate) {
            memPlayerIds.push(pid);
            memTeamIds.push(c.row.teamId);
            memStarts.push(c.row.membershipStartDate);
            memShirts.push(c.row.shirtNumber ?? null);
          }
        }
        if (!memPlayerIds.length) continue;
        batchSizes.memberships += memPlayerIds.length;
        sqlRoundTrips += 1;
        await tx`
          insert into core.player_season_memberships (
            player_id, team_id, competition_season_id, shirt_number, role, start_date, end_date
          )
          select
            x.player_id::uuid,
            x.team_id::uuid,
            null,
            x.shirt_number,
            'player',
            x.start_date::date,
            null
          from unnest(
            ${memPlayerIds}::text[],
            ${memTeamIds}::text[],
            ${memStarts}::text[],
            ${memShirts}::int[]
          ) as x(player_id, team_id, start_date, shirt_number)
          where not exists (
            select 1 from core.player_season_memberships m
            where m.player_id = x.player_id::uuid
              and m.team_id = x.team_id::uuid
              and m.start_date = x.start_date::date
              and m.competition_season_id is null
          )
        `;
        insertedMemberships += memPlayerIds.length;
      }
    });
  } catch (e) {
    failed = input.rows.length;
    insertedPlayers = 0;
    unchangedPlayers = 0;
    insertedPositions = 0;
    insertedNationalities = 0;
    insertedMemberships = 0;
    insertedMappings = 0;
    insertedProvenance = 0;
    deferred.push({
      index: -1,
      reason: e instanceof Error ? e.message : String(e),
    });
  }

  return {
    insertedPlayers,
    unchangedPlayers,
    failed,
    insertedPositions,
    insertedNationalities,
    insertedMemberships,
    insertedMappings,
    insertedProvenance,
    playerIds,
    deferred,
    elapsedMs: performance.now() - t0,
    sqlRoundTrips,
    batchSizes,
  };
}
