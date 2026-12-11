/**
 * Genuine multi-row historical match persistence.
 * Prefetch + unnest inserts — not per-entity persistMatch loops.
 * Date-only kickoffs use kickoff_precision=date and must not merge with timed fixtures.
 */
import type postgres from "postgres";
import { createHash } from "node:crypto";
import { buildMatchIdentityLockKey } from "./match-identity";

export type BulkMatchInput = {
  competitionSeasonId: string;
  homeTeamId: string;
  awayTeamId: string;
  status?: string;
  kickoffAt?: string | null;
  kickoffPrecision?: "exact" | "date" | "unknown";
  roundName?: string | null;
  matchday?: number | null;
  homeScoreFt?: number | null;
  awayScoreFt?: number | null;
  homeScoreHt?: number | null;
  awayScoreHt?: number | null;
  homeScoreEt?: number | null;
  awayScoreEt?: number | null;
  homeScorePen?: number | null;
  awayScorePen?: number | null;
  /** True only when the source explicitly marks a neutral venue. */
  isNeutralVenue?: boolean | null;
  providerCode?: string | null;
  externalId?: string | null;
};

export type BulkMatchPersistResult = {
  examined: number;
  inserted: number;
  unchanged: number;
  scoresUpserted: number;
  mappingsInserted: number;
  provenanceInserted: number;
  updated: number;
  failed: number;
  deferred: Array<{ index: number; reason: string }>;
  matchIds: string[];
  elapsedMs: number;
  sqlRoundTrips: number;
};

const STATUSES = new Set([
  "scheduled",
  "live",
  "finished",
  "postponed",
  "suspended",
  "abandoned",
  "cancelled",
  "awarded",
]);

function hash(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v)).digest("hex");
}

function normalizeStatus(raw: string | undefined): string {
  const s = (raw ?? "scheduled").toLowerCase();
  if (STATUSES.has(s)) return s;
  if (s === "complete" || s === "completed" || s === "ft") return "finished";
  if (s === "pst") return "postponed";
  if (s === "abd") return "abandoned";
  return "scheduled";
}

function kickoffDateKey(iso: string | null | undefined, precision: string): string {
  if (!iso || precision === "unknown") return "unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  if (precision === "date") return d.toISOString().slice(0, 10);
  return d.toISOString().slice(0, 13);
}

function isMidnightUtc(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d.toISOString().endsWith("T00:00:00.000Z");
}

export async function bulkPersistMatches(input: {
  sql: postgres.Sql;
  rows: BulkMatchInput[];
  chunkSize?: number;
  phaseLabel?: string;
}): Promise<BulkMatchPersistResult> {
  const t0 = performance.now();
  const chunkSize = Math.max(1, Math.min(input.chunkSize ?? 100, 500));
  const phaseLabel = input.phaseLabel ?? "6.4";
  const deferred: Array<{ index: number; reason: string }> = [];
  const matchIds: string[] = [];
  let inserted = 0;
  let unchanged = 0;
  let scoresUpserted = 0;
  let mappingsInserted = 0;
  let provenanceInserted = 0;
  let updated = 0;
  let failed = 0;
  let sqlRoundTrips = 0;

  const prepared = input.rows.map((row, index) => {
    if (!row.competitionSeasonId || !row.homeTeamId || !row.awayTeamId) {
      deferred.push({ index, reason: "missing_dependency" });
      failed += 1;
      return null;
    }
    if (row.homeTeamId === row.awayTeamId) {
      deferred.push({ index, reason: "home_away_identical" });
      failed += 1;
      return null;
    }
    const precision: "exact" | "date" | "unknown" =
      row.kickoffPrecision ?? (row.kickoffAt ? "exact" : "unknown");
    if (precision === "unknown" && !row.externalId) {
      deferred.push({ index, reason: "unknown_kickoff_without_provider_id" });
      failed += 1;
      return null;
    }
    const status = normalizeStatus(row.status);
    const dateKey = kickoffDateKey(row.kickoffAt, precision);
    const storedKickoff =
      !row.kickoffAt || dateKey === "unknown"
        ? null
        : precision === "date"
          ? `${dateKey}T00:00:00.000Z`
          : row.kickoffAt;
    const identityKey = [
      row.competitionSeasonId,
      row.homeTeamId,
      row.awayTeamId,
      dateKey,
      precision,
    ].join(":");
    const lockKey = buildMatchIdentityLockKey({
      competitionSeasonId: row.competitionSeasonId,
      homeTeamId: row.homeTeamId,
      awayTeamId: row.awayTeamId,
      kickoffAt: precision === "exact" ? storedKickoff : null,
    });
    return {
      index,
      row: { ...row, kickoffAt: storedKickoff },
      status,
      precision,
      identityKey,
      lockKey,
      contentHash: hash({ identityKey, row }),
    };
  });
  const valid = prepared.filter((p): p is NonNullable<(typeof prepared)[number]> => p != null);

  if (!valid.length) {
    return {
      examined: input.rows.length,
      inserted: 0,
      unchanged: 0,
      scoresUpserted: 0,
      mappingsInserted: 0,
      provenanceInserted: 0,
      updated: 0,
      failed,
      deferred,
      matchIds,
      elapsedMs: performance.now() - t0,
      sqlRoundTrips: 0,
    };
  }

  try {
    await input.sql.begin(async (tx) => {
      const providers = [
        ...new Set(valid.map((v) => v.row.providerCode).filter((p): p is string => Boolean(p))),
      ];
      const externals = [
        ...new Set(valid.map((v) => v.row.externalId).filter((e): e is string => Boolean(e))),
      ];
      sqlRoundTrips += 1;
      const existingMaps =
        providers.length && externals.length
          ? await tx<
              { provider_code: string; external_id: string; canonical_entity_id: string }[]
            >`
              select provider_code, external_id, canonical_entity_id::text
              from ingestion.external_entity_ids
              where entity_kind = 'match'
                and provider_code = any(${providers}::text[])
                and external_id = any(${externals}::text[])
            `
          : [];
      const mapKey = (p: string, e: string) => `${p}::${e}`;
      const mapByExt = new Map(
        existingMaps.map((m) => [
          mapKey(String(m.provider_code), String(m.external_id)),
          String(m.canonical_entity_id),
        ]),
      );

      const mappedEntities = [...new Set(mapByExt.values())];
      let matchesByEntity: { id: string; entity_id: string }[] = [];
      if (mappedEntities.length) {
        sqlRoundTrips += 1;
        matchesByEntity = await tx`
          select m.id::text, er.id::text as entity_id
          from matches.matches m
          join core.entity_registry er on er.metadata->>'matchId' = m.id::text
          where er.id = any(${mappedEntities}::uuid[])
        `;
      }
      const matchByEntity = new Map(matchesByEntity.map((r) => [r.entity_id, r.id]));

      const seasonIds = [...new Set(valid.map((v) => v.row.competitionSeasonId))];
      sqlRoundTrips += 1;
      const existingFixtures = await tx<
        {
          id: string;
          competition_season_id: string;
          home_team_id: string;
          away_team_id: string;
          kickoff_at: string | null;
          kickoff_precision: string | null;
        }[]
      >`
        select id::text, competition_season_id::text, home_team_id::text, away_team_id::text,
               kickoff_at::text, kickoff_precision
        from matches.matches
        where competition_season_id = any(${seasonIds}::uuid[])
      `;
      const fixtureBuckets = new Map<string, string[]>();
      const addBucket = (key: string, id: string) => {
        const list = fixtureBuckets.get(key) ?? [];
        if (!list.includes(id)) list.push(id);
        fixtureBuckets.set(key, list);
      };
      for (const f of existingFixtures) {
        const prec = String(f.kickoff_precision ?? "exact");
        addBucket(
          [
            f.competition_season_id,
            f.home_team_id,
            f.away_team_id,
            kickoffDateKey(f.kickoff_at, prec),
            prec,
          ].join(":"),
          f.id,
        );
        // Date-only OF fixtures stored as exact+midnight must not duplicate on date identity.
        if (prec === "exact" && isMidnightUtc(f.kickoff_at)) {
          addBucket(
            [
              f.competition_season_id,
              f.home_team_id,
              f.away_team_id,
              kickoffDateKey(f.kickoff_at, "date"),
              "date",
            ].join(":"),
            f.id,
          );
        }
      }

      const toInsert: typeof valid = [];
      const reuse: Array<{ item: (typeof valid)[number]; matchId: string }> = [];
      const seenIdentity = new Map<string, number>();
      for (const item of valid) {
        if (item.row.providerCode && item.row.externalId) {
          const mapped = mapByExt.get(
            mapKey(String(item.row.providerCode), String(item.row.externalId)),
          );
          if (mapped) {
            const mid = matchByEntity.get(mapped);
            if (mid) {
              matchIds[item.index] = mid;
              reuse.push({ item, matchId: mid });
              continue;
            }
          }
        }
        const dupIdx = seenIdentity.get(item.identityKey);
        if (dupIdx != null) {
          deferred.push({ index: item.index, reason: "ambiguous_batch_identity" });
          failed += 1;
          continue;
        }
        seenIdentity.set(item.identityKey, item.index);
        const bucket = fixtureBuckets.get(item.identityKey) ?? [];
        if (bucket.length > 1) {
          deferred.push({ index: item.index, reason: "ambiguous_existing_fixture" });
          failed += 1;
          continue;
        }
        if (bucket.length === 1) {
          matchIds[item.index] = bucket[0]!;
          reuse.push({ item, matchId: bucket[0]! });
          continue;
        }
        toInsert.push(item);
      }

      if (reuse.length) {
        const reuseIds = reuse.map((item) => item.matchId);
        sqlRoundTrips += 1;
        const storedRows = await tx<
          { id: string; status: string; home_ft: number | null; away_ft: number | null }[]
        >`
          select m.id::text, m.status, s.home_score_ft as home_ft, s.away_score_ft as away_ft
          from matches.matches m
          left join matches.match_scores s on s.match_id = m.id
          where m.id = any(${reuseIds}::uuid[])
        `;
        const storedById = new Map(storedRows.map((row) => [row.id, row]));
        const statusIds: string[] = [];
        const statusValues: string[] = [];
        const scoreIds: string[] = [];
        const homeScores: number[] = [];
        const awayScores: number[] = [];
        for (const wrapped of reuse) {
          const item = wrapped.item;
          const current = storedById.get(wrapped.matchId);
          const incomingVerified = item.row.homeScoreFt != null && item.row.awayScoreFt != null;
          const storedVerified = current?.status === "finished" && current.home_ft != null && current.away_ft != null;
          if (storedVerified && !incomingVerified) {
            unchanged += 1;
            continue;
          }
          const sameStatus = current?.status === item.status;
          const sameScore = !incomingVerified || (current?.home_ft === item.row.homeScoreFt && current?.away_ft === item.row.awayScoreFt);
          if (sameStatus && sameScore) {
            unchanged += 1;
            continue;
          }
          statusIds.push(wrapped.matchId);
          statusValues.push(item.status);
          if (incomingVerified) {
            scoreIds.push(wrapped.matchId);
            homeScores.push(item.row.homeScoreFt!);
            awayScores.push(item.row.awayScoreFt!);
          }
          updated += 1;
        }
        if (statusIds.length) {
          sqlRoundTrips += 1;
          await tx`
            update matches.matches m
            set status = v.status, updated_at = now()
            from unnest(${statusIds}::text[], ${statusValues}::text[]) as v(id, status)
            where m.id = v.id::uuid
          `;
          sqlRoundTrips += 1;
          await tx`
            insert into matches.match_status_history (match_id, status, note)
            select x.id::uuid, x.status, 'provider_status'
            from unnest(${statusIds}::text[], ${statusValues}::text[]) as x(id, status)
          `;
        }
        if (scoreIds.length) {
          sqlRoundTrips += 1;
          await tx`
            insert into matches.match_scores (match_id, home_score_ft, away_score_ft)
            select x.id::uuid, x.home_ft::smallint, x.away_ft::smallint
            from unnest(${scoreIds}::text[], ${homeScores}::int[], ${awayScores}::int[]) as x(id, home_ft, away_ft)
            on conflict (match_id) do update set
              home_score_ft = coalesce(excluded.home_score_ft, match_scores.home_score_ft),
              away_score_ft = coalesce(excluded.away_score_ft, match_scores.away_score_ft),
              updated_at = now()
          `;
          scoresUpserted += scoreIds.length;
        }
        sqlRoundTrips += 1;
        const entities = await tx<{ id: string; match_id: string }[]>`
          select id::text, metadata->>'matchId' as match_id
          from core.entity_registry
          where metadata->>'matchId' = any(${reuseIds}::text[])
        `;
        const entityByMatch = new Map(entities.map((row) => [row.match_id, row.id]));
        const missingRegistry = reuse.filter((item) => !entityByMatch.get(item.matchId));
        if (missingRegistry.length) {
          const keys = missingRegistry.map((item) => `match:${item.item.identityKey}`);
          const names = missingRegistry.map((item) => `Match ${item.item.lockKey.slice(0, 40)}`);
          const hashes = missingRegistry.map((item) => item.item.contentHash);
          sqlRoundTrips += 1;
          const created = await tx<{ id: string; canonical_key: string }[]>`
            insert into core.entity_registry (entity_kind, canonical_key, display_name, metadata)
            select 'match', x.canonical_key, x.display_name, jsonb_build_object('phase', ${phaseLabel}::text, 'hash', x.content_hash)
            from unnest(${keys}::text[], ${names}::text[], ${hashes}::text[])
              as x(canonical_key, display_name, content_hash)
            on conflict (canonical_key) do update set updated_at = now()
            returning id::text, canonical_key
          `;
          const createdByKey = new Map(created.map((row) => [row.canonical_key, row.id]));
          const entityIds = missingRegistry.map((item) => createdByKey.get(`match:${item.item.identityKey}`) ?? "");
          const matchIdsForRegistry = missingRegistry.map((item) => item.matchId);
          sqlRoundTrips += 1;
          await tx`
            update core.entity_registry er
            set metadata = coalesce(er.metadata, '{}'::jsonb) || jsonb_build_object('matchId', v.match_id)
            from unnest(${entityIds}::text[], ${matchIdsForRegistry}::text[]) as v(entity_id, match_id)
            where er.id = v.entity_id::uuid
          `;
          missingRegistry.forEach((item, index) => {
            const entityId = entityIds[index];
            if (entityId) entityByMatch.set(item.matchId, entityId);
          });
        }
        const existingMaps = await tx<{ external_id: string }[]>`
          select external_id
          from ingestion.external_entity_ids
          where entity_kind = 'match'
            and external_id = any(${reuse.map((item) => item.item.row.externalId ?? "")}::text[])
        `;
        sqlRoundTrips += 1;
        const alreadyMapped = new Set(existingMaps.map((row) => row.external_id));
        const changedIds = new Set(statusIds);
        const mapEntities: string[] = [];
        const mapProviders: string[] = [];
        const mapExternals: string[] = [];
        const provEntities: string[] = [];
        const provRecords: string[] = [];
        const provProviders: string[] = [];
        const provHashes: string[] = [];
        for (const wrapped of reuse) {
          const item = wrapped.item;
          const entityId = entityByMatch.get(wrapped.matchId);
          if (!entityId || !item.row.providerCode || !item.row.externalId) continue;
          mapEntities.push(entityId);
          mapProviders.push(item.row.providerCode);
          mapExternals.push(item.row.externalId);
          if (!changedIds.has(wrapped.matchId) && alreadyMapped.has(item.row.externalId)) continue;
          provEntities.push(entityId);
          provRecords.push(wrapped.matchId);
          provProviders.push(item.row.providerCode);
          provHashes.push(item.contentHash);
        }
        if (mapEntities.length) {
          sqlRoundTrips += 1;
          await tx`
            insert into ingestion.external_entity_ids (
              provider_code, entity_kind, external_id, canonical_entity_id
            )
            select x.provider_code, 'match', x.external_id, x.canonical_entity_id::uuid
            from unnest(${mapProviders}::text[], ${mapExternals}::text[], ${mapEntities}::text[])
              as x(provider_code, external_id, canonical_entity_id)
            on conflict (provider_code, entity_kind, external_id) do nothing
          `;
          mappingsInserted += mapEntities.length;
        }
        if (provEntities.length) {
          sqlRoundTrips += 1;
          await tx`
            insert into ingestion.source_provenance (
              canonical_entity_id, record_kind, record_id, provider_code, content_hash, payload
            )
            select x.canonical_entity_id::uuid, 'match', x.record_id, x.provider_code, x.content_hash,
                   jsonb_build_object('phase', ${phaseLabel}::text, 'reused', true)
            from unnest(${provEntities}::text[], ${provRecords}::text[], ${provProviders}::text[], ${provHashes}::text[])
              as x(canonical_entity_id, record_id, provider_code, content_hash)
          `;
          provenanceInserted += provEntities.length;
        }
      }

      for (let offset = 0; offset < toInsert.length; offset += chunkSize) {
        const chunk = toInsert.slice(offset, offset + chunkSize);
        const keys = chunk.map((c) => `match:${c.identityKey}`);
        const names = chunk.map((c) => `Match ${c.lockKey.slice(0, 40)}`);
        const hashes = chunk.map((c) => c.contentHash);
        sqlRoundTrips += 1;
        const registry = await tx<{ id: string; canonical_key: string }[]>`
          insert into core.entity_registry (entity_kind, canonical_key, display_name, metadata)
          select 'match', x.canonical_key, x.display_name,
                 jsonb_build_object('phase', ${phaseLabel}::text, 'hash', x.content_hash)
          from unnest(${keys}::text[], ${names}::text[], ${hashes}::text[])
            as x(canonical_key, display_name, content_hash)
          on conflict (canonical_key) do update
            set updated_at = now()
          returning id::text, canonical_key
        `;
        const entityByKey = new Map(registry.map((r) => [r.canonical_key, r.id]));

        const season = chunk.map((c) => c.row.competitionSeasonId);
        const home = chunk.map((c) => c.row.homeTeamId);
        const away = chunk.map((c) => c.row.awayTeamId);
        const status = chunk.map((c) => c.status);
        const kickoffs = chunk.map((c) => c.row.kickoffAt ?? "");
        const precision = chunk.map((c) => c.precision);
        const rounds = chunk.map((c) => c.row.roundName ?? "");
        const matchdays = chunk.map((c) => c.row.matchday ?? 0);
        const chashes = chunk.map((c) => c.contentHash);
        sqlRoundTrips += 1;
        const insertedRows = await tx<{ id: string; content_hash: string }[]>`
          insert into matches.matches (
            competition_season_id, home_team_id, away_team_id, status, kickoff_at,
            kickoff_precision, round_name, matchday, content_hash, is_neutral_venue
          )
          select
            x.competition_season_id::uuid,
            x.home_team_id::uuid,
            x.away_team_id::uuid,
            x.status,
            nullif(x.kickoff_at, '')::timestamptz,
            x.kickoff_precision,
            nullif(x.round_name, ''),
            nullif(x.matchday, 0)::smallint,
            x.content_hash,
            x.is_neutral_venue
          from unnest(
            ${season}::text[],
            ${home}::text[],
            ${away}::text[],
            ${status}::text[],
            ${kickoffs}::text[],
            ${precision}::text[],
            ${rounds}::text[],
            ${matchdays}::int[],
            ${chashes}::text[],
            ${chunk.map((c) => c.row.isNeutralVenue === true)}::boolean[]
          ) as x(
            competition_season_id, home_team_id, away_team_id, status, kickoff_at,
            kickoff_precision, round_name, matchday, content_hash, is_neutral_venue
          )
          returning id::text, content_hash
        `;
        if (insertedRows.length !== chunk.length) {
          throw new Error("bulk match insert row count mismatch");
        }
        inserted += insertedRows.length;
        const idByHash = new Map(insertedRows.map((r) => [r.content_hash, r.id]));
        const entityIds: string[] = [];
        const matchIdChunk: string[] = [];
        for (const c of chunk) {
          const mid = idByHash.get(c.contentHash);
          if (!mid) throw new Error("bulk match insert missing returned hash");
          matchIds[c.index] = mid;
          matchIdChunk.push(mid);
          const eid = entityByKey.get(`match:${c.identityKey}`);
          if (!eid) throw new Error("bulk match registry row missing");
          entityIds.push(eid);
        }
        sqlRoundTrips += 1;
        await tx`
          update core.entity_registry er
          set metadata = coalesce(er.metadata, '{}'::jsonb) || jsonb_build_object('matchId', v.match_id)
          from unnest(${entityIds}::text[], ${matchIdChunk}::text[]) as v(entity_id, match_id)
          where er.id = v.entity_id::uuid
        `;

        const histIds = matchIdChunk;
        const histStatus = chunk.map((c) => c.status);
        sqlRoundTrips += 1;
        await tx`
          insert into matches.match_status_history (match_id, status, note)
          select x.match_id::uuid, x.status, 'created'
          from unnest(${histIds}::text[], ${histStatus}::text[]) as x(match_id, status)
        `;

        const hft = chunk.map((c) => c.row.homeScoreFt ?? -1);
        const aft = chunk.map((c) => c.row.awayScoreFt ?? -1);
        const het = chunk.map((c) => c.row.homeScoreEt ?? -1);
        const aet = chunk.map((c) => c.row.awayScoreEt ?? -1);
        const hpen = chunk.map((c) => c.row.homeScorePen ?? -1);
        const apen = chunk.map((c) => c.row.awayScorePen ?? -1);
        sqlRoundTrips += 1;
        await tx`
          insert into matches.match_scores (
            match_id, home_score_ft, away_score_ft,
            home_score_et, away_score_et, home_score_pen, away_score_pen
          )
          select
            x.match_id::uuid,
            nullif(x.hft, -1)::smallint,
            nullif(x.aft, -1)::smallint,
            nullif(x.het, -1)::smallint,
            nullif(x.aet, -1)::smallint,
            nullif(x.hpen, -1)::smallint,
            nullif(x.apen, -1)::smallint
          from unnest(
            ${matchIdChunk}::text[],
            ${hft}::int[],
            ${aft}::int[],
            ${het}::int[],
            ${aet}::int[],
            ${hpen}::int[],
            ${apen}::int[]
          ) as x(match_id, hft, aft, het, aet, hpen, apen)
          on conflict (match_id) do update set
            home_score_ft = coalesce(excluded.home_score_ft, match_scores.home_score_ft),
            away_score_ft = coalesce(excluded.away_score_ft, match_scores.away_score_ft),
            home_score_et = coalesce(excluded.home_score_et, match_scores.home_score_et),
            away_score_et = coalesce(excluded.away_score_et, match_scores.away_score_et),
            home_score_pen = coalesce(excluded.home_score_pen, match_scores.home_score_pen),
            away_score_pen = coalesce(excluded.away_score_pen, match_scores.away_score_pen),
            updated_at = now()
        `;
        scoresUpserted += matchIdChunk.length;

        const mapEntities: string[] = [];
        const mapProviders: string[] = [];
        const mapExternals: string[] = [];
        const provEntities: string[] = [];
        const provRecords: string[] = [];
        const provProviders: string[] = [];
        const provHashes: string[] = [];
        for (let i = 0; i < chunk.length; i++) {
          const c = chunk[i]!;
          const mid = matchIdChunk[i]!;
          const eid = entityIds[i]!;
          if (c.row.providerCode && c.row.externalId) {
            mapEntities.push(eid);
            mapProviders.push(c.row.providerCode);
            mapExternals.push(c.row.externalId);
          }
          provEntities.push(eid);
          provRecords.push(mid);
          provProviders.push(c.row.providerCode ?? "manual");
          provHashes.push(c.contentHash);
        }
        if (mapEntities.length) {
          sqlRoundTrips += 1;
          await tx`
            insert into ingestion.external_entity_ids (
              provider_code, entity_kind, external_id, canonical_entity_id
            )
            select x.provider_code, 'match', x.external_id, x.canonical_entity_id::uuid
            from unnest(
              ${mapProviders}::text[],
              ${mapExternals}::text[],
              ${mapEntities}::text[]
            ) as x(provider_code, external_id, canonical_entity_id)
            on conflict (provider_code, entity_kind, external_id) do nothing
          `;
          mappingsInserted += mapEntities.length;
        }
        if (provEntities.length) {
          sqlRoundTrips += 1;
          await tx`
            insert into ingestion.source_provenance (
              canonical_entity_id, record_kind, record_id, provider_code, content_hash, payload
            )
            select x.canonical_entity_id::uuid, 'match', x.record_id, x.provider_code, x.content_hash,
                   jsonb_build_object('phase', ${phaseLabel}::text, 'bulk', true)
            from unnest(
              ${provEntities}::text[],
              ${provRecords}::text[],
              ${provProviders}::text[],
              ${provHashes}::text[]
            ) as x(canonical_entity_id, record_id, provider_code, content_hash)
          `;
          provenanceInserted += provEntities.length;
        }
      }

    });
  } catch (e) {
    failed = input.rows.length;
    inserted = 0;
    unchanged = 0;
    scoresUpserted = 0;
    mappingsInserted = 0;
    provenanceInserted = 0;
    updated = 0;
    deferred.push({
      index: -1,
      reason: e instanceof Error ? e.message : String(e),
    });
  }

  return {
    examined: input.rows.length,
    inserted,
    unchanged,
    scoresUpserted,
    mappingsInserted,
    provenanceInserted,
    updated,
    failed,
    deferred,
    matchIds,
    elapsedMs: performance.now() - t0,
    sqlRoundTrips,
  };
}
