/**
 * Multi-row enrichment updates for existing players (DOB, bio, nationality).
 * Does not create players; does not overwrite non-null fields with null.
 */
import type postgres from "postgres";
import { createHash } from "node:crypto";

export type PlayerEnrichRow = {
  playerId: string;
  entityId: string;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  heightCm?: number | null;
  weightKg?: number | null;
  preferredFoot?: string | null;
  nationalityCountryId?: string | null;
  providerCode?: string | null;
};

export type BulkPlayerEnrichResult = {
  examined: number;
  updatedPlayers: number;
  unchangedPlayers: number;
  nationalitiesInserted: number;
  provenanceInserted: number;
  failed: number;
  deferred: Array<{ playerId: string; reason: string }>;
  elapsedMs: number;
  sqlRoundTrips: number;
};

function hash(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v)).digest("hex");
}

/** Compose birthplace without duplicating a country suffix on replay. */
export function composeBirthplace(
  place: string | null | undefined,
  country: string | null | undefined,
): string | null {
  const p = place?.trim() || null;
  const c = country?.trim() || null;
  if (!p && !c) return null;
  if (!p) return c;
  if (!c) return p;
  const pl = p.toLowerCase();
  const cl = c.toLowerCase();
  if (pl === cl || pl.endsWith(`, ${cl}`) || pl.endsWith(`,${cl}`) || pl.endsWith(cl)) {
    return p;
  }
  return `${p}, ${c}`;
}

export function parseHeightCm(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  const s = String(raw);
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  // AF sometimes returns meters (1.80)
  if (n > 0 && n < 3) return Math.round(n * 100);
  if (n >= 100 && n <= 250) return Math.round(n);
  return null;
}

export function parseWeightKg(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  const s = String(raw);
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 30 || n > 200) return null;
  return Math.round(n);
}

/**
 * Enrich existing players in bounded multi-row updates.
 * Never clears existing non-null bio fields.
 */
export async function bulkEnrichPlayers(input: {
  sql: postgres.Sql;
  rows: PlayerEnrichRow[];
  chunkSize?: number;
  phaseLabel?: string;
}): Promise<BulkPlayerEnrichResult> {
  const t0 = performance.now();
  const phaseLabel = input.phaseLabel ?? "6.3c.2";
  const chunkSize = Math.max(1, Math.min(input.chunkSize ?? 100, 500));
  let sqlRoundTrips = 0;
  let updatedPlayers = 0;
  let unchangedPlayers = 0;
  let nationalitiesInserted = 0;
  let provenanceInserted = 0;
  let failed = 0;
  const deferred: Array<{ playerId: string; reason: string }> = [];

  const rows = input.rows.filter((r) => r.playerId && r.entityId);
  if (!rows.length) {
    return {
      examined: 0,
      updatedPlayers: 0,
      unchangedPlayers: 0,
      nationalitiesInserted: 0,
      provenanceInserted: 0,
      failed: 0,
      deferred,
      elapsedMs: 0,
      sqlRoundTrips: 0,
    };
  }

  try {
    await input.sql.begin(async (tx) => {
      for (let offset = 0; offset < rows.length; offset += chunkSize) {
        const chunk = rows.slice(offset, offset + chunkSize);
        const ids = chunk.map((r) => r.playerId);

        sqlRoundTrips += 1;
        const existing = await tx<
          {
            id: string;
            entity_id: string;
            date_of_birth: string | null;
            place_of_birth: string | null;
            height_cm: number | null;
            weight_kg: number | null;
            preferred_foot: string | null;
          }[]
        >`
          select id::text, entity_id::text, date_of_birth::text, place_of_birth,
                 height_cm, weight_kg, preferred_foot
          from core.players
          where id = any(${ids}::uuid[])
        `;
        const byId = new Map(existing.map((e) => [e.id, e]));

        const updIds: string[] = [];
        const dobs: string[] = [];
        const places: Array<string | null> = [];
        const heights: Array<number | null> = [];
        const weights: Array<number | null> = [];
        const feet: Array<string | null> = [];
        const enrichedForProv: PlayerEnrichRow[] = [];

        for (const row of chunk) {
          const cur = byId.get(row.playerId);
          if (!cur) {
            deferred.push({ playerId: row.playerId, reason: "player_missing" });
            failed += 1;
            continue;
          }
          const nextDob = cur.date_of_birth
            ? cur.date_of_birth
            : row.dateOfBirth
              ? row.dateOfBirth.slice(0, 10)
              : null;
          // Conflicting DOB: defer
          if (
            cur.date_of_birth &&
            row.dateOfBirth &&
            cur.date_of_birth.slice(0, 10) !== row.dateOfBirth.slice(0, 10)
          ) {
            deferred.push({ playerId: row.playerId, reason: "dob_conflict" });
            unchangedPlayers += 1;
            continue;
          }
          const nextPlace = cur.place_of_birth ?? row.placeOfBirth ?? null;
          const nextHeight = cur.height_cm ?? row.heightCm ?? null;
          const nextWeight = cur.weight_kg ?? row.weightKg ?? null;
          const nextFoot = cur.preferred_foot ?? row.preferredFoot ?? null;

          const changed =
            nextDob !== (cur.date_of_birth ? cur.date_of_birth.slice(0, 10) : null) ||
            nextPlace !== cur.place_of_birth ||
            nextHeight !== cur.height_cm ||
            nextWeight !== cur.weight_kg ||
            nextFoot !== cur.preferred_foot;

          if (!changed && !row.nationalityCountryId) {
            unchangedPlayers += 1;
            continue;
          }

          if (changed) {
            updIds.push(row.playerId);
            dobs.push(nextDob ?? "");
            places.push(nextPlace);
            heights.push(nextHeight);
            weights.push(nextWeight);
            feet.push(nextFoot);
            enrichedForProv.push(row);
          } else {
            unchangedPlayers += 1;
          }
        }

        if (updIds.length) {
          sqlRoundTrips += 1;
          await tx`
            update core.players p
            set
              date_of_birth = nullif(v.dob, '')::date,
              place_of_birth = coalesce(v.place_of_birth, p.place_of_birth),
              height_cm = coalesce(v.height_cm, p.height_cm),
              weight_kg = coalesce(v.weight_kg, p.weight_kg),
              preferred_foot = coalesce(v.preferred_foot, p.preferred_foot),
              updated_at = now()
            from unnest(
              ${updIds}::text[],
              ${dobs}::text[],
              ${places}::text[],
              ${heights}::int[],
              ${weights}::int[],
              ${feet}::text[]
            ) as v(id, dob, place_of_birth, height_cm, weight_kg, preferred_foot)
            where p.id = v.id::uuid
          `;
          updatedPlayers += updIds.length;
        }

        const natPlayerIds: string[] = [];
        const natCountryIds: string[] = [];
        for (const row of chunk) {
          if (row.nationalityCountryId && byId.has(row.playerId)) {
            natPlayerIds.push(row.playerId);
            natCountryIds.push(row.nationalityCountryId);
          }
        }
        if (natPlayerIds.length) {
          sqlRoundTrips += 1;
          await tx`
            insert into core.player_nationalities (player_id, country_id, is_primary)
            select x.player_id::uuid, x.country_id::uuid, true
            from unnest(${natPlayerIds}::text[], ${natCountryIds}::text[])
              as x(player_id, country_id)
            on conflict do nothing
          `;
          nationalitiesInserted += natPlayerIds.length;
        }

        if (enrichedForProv.length) {
          const eIds = enrichedForProv.map((r) => r.entityId);
          const pIds = enrichedForProv.map((r) => r.playerId);
          const providers = enrichedForProv.map((r) => r.providerCode ?? "api_football");
          const hashes = enrichedForProv.map((r) => hash(r));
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
              jsonb_build_object('enrichment', true, 'phase', ${phaseLabel}::text)
            from unnest(
              ${eIds}::text[],
              ${pIds}::text[],
              ${providers}::text[],
              ${hashes}::text[]
            ) as x(canonical_entity_id, record_id, provider_code, content_hash)
          `;
          provenanceInserted += enrichedForProv.length;
        }
      }
    });
  } catch (e) {
    failed = rows.length;
    updatedPlayers = 0;
    nationalitiesInserted = 0;
    provenanceInserted = 0;
    deferred.push({
      playerId: "*",
      reason: e instanceof Error ? e.message : String(e),
    });
  }

  return {
    examined: rows.length,
    updatedPlayers,
    unchangedPlayers,
    nationalitiesInserted,
    provenanceInserted,
    failed,
    deferred,
    elapsedMs: performance.now() - t0,
    sqlRoundTrips,
  };
}

export type PositionRepairRow = {
  playerId: string;
  positionCode: string;
};

/**
 * Insert primary positions only for players who currently have none.
 * Does not invent codes; caller must supply normalized evidence.
 */
export async function bulkRepairPlayerPositions(input: {
  sql: postgres.Sql;
  rows: PositionRepairRow[];
}): Promise<{
  examined: number;
  inserted: number;
  skippedAlreadyHasPosition: number;
  skippedInvalid: number;
  sqlRoundTrips: number;
  elapsedMs: number;
}> {
  const t0 = performance.now();
  const valid = input.rows.filter(
    (r) => r.playerId && r.positionCode && r.positionCode.trim().length > 0,
  );
  if (!valid.length) {
    return {
      examined: 0,
      inserted: 0,
      skippedAlreadyHasPosition: 0,
      skippedInvalid: input.rows.length,
      sqlRoundTrips: 0,
      elapsedMs: 0,
    };
  }
  const ids = valid.map((r) => r.playerId);
  const codes = valid.map((r) => r.positionCode.trim());
  let sqlRoundTrips = 0;
  sqlRoundTrips += 1;
  const result = await input.sql<{ inserted: number; skipped: number }[]>`
    with incoming as (
      select x.player_id::uuid as player_id, x.position_code
      from unnest(${ids}::text[], ${codes}::text[]) as x(player_id, position_code)
    ),
    eligible as (
      select i.player_id, i.position_code
      from incoming i
      where not exists (
        select 1 from core.player_positions p where p.player_id = i.player_id
      )
    ),
    ins as (
      insert into core.player_positions (player_id, position_code, is_primary)
      select player_id, position_code, true from eligible
      on conflict do nothing
      returning player_id
    )
    select
      (select count(*)::int from ins) as inserted,
      (select count(*)::int from incoming) - (select count(*)::int from eligible) as skipped
  `;
  return {
    examined: valid.length,
    inserted: Number(result[0]?.inserted ?? 0),
    skippedAlreadyHasPosition: Number(result[0]?.skipped ?? 0),
    skippedInvalid: input.rows.length - valid.length,
    sqlRoundTrips,
    elapsedMs: performance.now() - t0,
  };
}
