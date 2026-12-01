/**
 * Phase 5.1 production canonical writers — durable upserts into core/matches tables.
 * Concurrent match safety prefers `options.sql` + `pg_advisory_xact_lock`; otherwise best-effort distributed locks.
 */
import { and, eq, or, lt } from "drizzle-orm";
import type postgres from "postgres";
import { getDb } from "@/lib/db/client";
import { distributedLocks } from "@/lib/db/schema";
import { countriesRepo } from "@/lib/db/repositories";
import {
  findCompetitionBySlug,
  findSeasonByLabel,
  upsertCompetition,
  upsertCompetitionParticipant,
  upsertCompetitionSeason,
  upsertSeasonByLabel,
} from "@/lib/db/repositories/competitions";
import {
  createEntityRegistryRow,
  findEntityByCanonicalKey,
  findEntityById,
  upsertEntityRegistryByCanonicalKey,
} from "@/lib/db/repositories/entity-registry";
import { upsertMatchWithScores, type MatchUpsertInput } from "@/lib/db/repositories/matches";
import { upsertStadium } from "@/lib/db/repositories/stadiums";
import { upsertTeam } from "@/lib/db/repositories/teams";
import { parseSeasonLabel, normalizeMatchStatus } from "../normalizers/shared";

export type PersistCanonicalInput = {
  entityKind: string;
  merged: Record<string, unknown>;
  contentHash: string;
  action: "insert" | "update";
  canonicalId?: string;
  providerCode?: string;
  externalId?: string;
};

export type PersistCanonicalResult =
  | { ok: true; canonicalId: string; domainId?: string; action: "insert" | "update" | "unchanged" }
  | { ok: false; reason: "unsupported" | "invalid" | "conflict" | "missing_dependency"; message: string };

const UNSUPPORTED_ENTITY_KINDS = new Set([
  "standing",
  "standings",
  "standing_row",
  "transfer",
  "match_event",
  "lineup",
  "media",
  "player",
  "coach",
]);

export const SUPPORTED_ENTITY_KINDS = [
  "country",
  "region",
  "competition",
  "competition_season",
  "club",
  "national_team",
  "team",
  "stadium",
  "match",
  "participation",
] as const;

/** Alias used by import preflight / planner docs. */
export const INITIAL_IMPORT_SUPPORTED_KINDS = SUPPORTED_ENTITY_KINDS;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function asString(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

function asInt(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  const n = Number(String(value).trim());
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function parseKickoff(value: unknown): Date | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function bucketKickoffToHour(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  return `${y}-${m}-${day}T${h}`;
}

export function buildMatchIdentityLockKey(input: {
  competitionSeasonId: string;
  homeTeamId: string;
  awayTeamId: string;
  kickoffAt?: Date | string | null;
}): string {
  const kickoffBucket =
    input.kickoffAt != null ? bucketKickoffToHour(input.kickoffAt) : "unknown";
  return `match:${input.competitionSeasonId}:${input.homeTeamId}:${input.awayTeamId}:${kickoffBucket}`;
}

export async function acquireMatchIdentityLock(
  client: postgres.Sql,
  key: string,
): Promise<void> {
  await client`
    select pg_advisory_xact_lock(
      hashtext(${key}),
      hashtext(${"match_identity"})
    )
  `;
}

function kickoffHourWindow(kickoffAt: Date): { from: Date; to: Date } {
  const from = new Date(kickoffAt);
  from.setUTCMinutes(0, 0, 0);
  const to = new Date(from);
  to.setUTCHours(to.getUTCHours() + 1);
  to.setUTCMilliseconds(to.getUTCMilliseconds() - 1);
  return { from, to };
}

async function tryAcquireDistributedLock(lockKey: string, owner: string, ttlMs: number): Promise<boolean> {
  const db = getDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  const existing = await db
    .select()
    .from(distributedLocks)
    .where(eq(distributedLocks.lockKey, lockKey))
    .limit(1);
  if (existing[0]) {
    if (existing[0].expiresAt > now && existing[0].owner !== owner) {
      return false;
    }
    await db
      .update(distributedLocks)
      .set({ owner, expiresAt, updatedAt: now })
      .where(
        and(
          eq(distributedLocks.lockKey, lockKey),
          or(lt(distributedLocks.expiresAt, now), eq(distributedLocks.owner, owner)),
        ),
      );
    return true;
  }
  try {
    await db.insert(distributedLocks).values({ lockKey, owner, expiresAt });
    return true;
  } catch {
    return false;
  }
}

async function releaseDistributedLock(lockKey: string, owner: string): Promise<void> {
  const db = getDb();
  await db
    .delete(distributedLocks)
    .where(and(eq(distributedLocks.lockKey, lockKey), eq(distributedLocks.owner, owner)));
}

function mergeAction(
  preferred: "insert" | "update",
  observed: "insert" | "update" | "unchanged",
): "insert" | "update" | "unchanged" {
  if (observed === "unchanged") return "unchanged";
  return observed === "insert" ? "insert" : preferred === "insert" ? "insert" : "update";
}

async function persistCountry(
  input: PersistCanonicalInput,
): Promise<PersistCanonicalResult> {
  const iso2 = asString(input.merged.iso2)?.toUpperCase();
  const name = asString(input.merged.name);
  if (!iso2 || iso2.length !== 2 || !name) {
    return { ok: false, reason: "invalid", message: "country requires iso2 and name" };
  }
  const country = await countriesRepo.upsertCountryByIso2({
    iso2,
    name,
    iso3: asString(input.merged.iso3),
    regionId: isUuid(input.merged.regionId) ? input.merged.regionId : null,
    confederationId: isUuid(input.merged.confederationId) ? input.merged.confederationId : null,
  });
  const canonicalKey = `country:${iso2}`;
  const registry = await upsertEntityRegistryByCanonicalKey({
    entityKind: "country",
    canonicalKey,
    slug: slugify(iso2),
    displayName: name,
    metadata: { countryId: country.id },
  });
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: country.id,
    action: mergeAction(input.action, registry.action),
  };
}

async function persistRegion(input: PersistCanonicalInput): Promise<PersistCanonicalResult> {
  const code = asString(input.merged.code);
  const name = asString(input.merged.name);
  if (!code || !name) {
    return { ok: false, reason: "invalid", message: "region requires code and name" };
  }
  const upserted = await countriesRepo.upsertRegionByCode({ code, name });
  const registry = await upsertEntityRegistryByCanonicalKey({
    entityKind: "region",
    canonicalKey: `region:${code}`,
    slug: slugify(code),
    displayName: name,
    metadata: { regionId: upserted.row.id },
  });
  const observed: "insert" | "update" | "unchanged" =
    upserted.action === "insert" || registry.action === "insert"
      ? "insert"
      : registry.action === "unchanged" && upserted.action === "update"
        ? "update"
        : registry.action;
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: upserted.row.id,
    action: mergeAction(input.action, observed),
  };
}

async function persistCompetition(
  input: PersistCanonicalInput,
): Promise<PersistCanonicalResult> {
  const name = asString(input.merged.name);
  const competitionType = asString(input.merged.competitionType);
  if (!name || !competitionType) {
    return {
      ok: false,
      reason: "invalid",
      message: "competition requires name and competitionType",
    };
  }
  const slug = asString(input.merged.slug) ?? slugify(name);
  const canonicalKey = `competition:${slug}`;
  const existingRegistry = await findEntityByCanonicalKey(canonicalKey);
  const registry = existingRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "competition",
        canonicalKey,
        slug,
        displayName: name,
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "competition",
          canonicalKey,
          slug,
          displayName: name,
        }),
        action: "insert" as const,
      };
  const slugOwner = await findCompetitionBySlug(slug);
  if (slugOwner && slugOwner.entityId !== registry.row.id) {
    return {
      ok: false,
      reason: "conflict",
      message: "Competition slug is already linked to a different canonical entity",
    };
  }
  const bySlug = await upsertCompetition({
    entityId: registry.row.id,
    slug,
    name,
    competitionType,
    shortName: asString(input.merged.shortName),
    format: asString(input.merged.format),
    countryId: isUuid(input.merged.countryId) ? input.merged.countryId : null,
    confederationId: isUuid(input.merged.confederationId) ? input.merged.confederationId : null,
    gender: asString(input.merged.gender),
    tier: asInt(input.merged.tier),
    isFeatured: input.merged.isFeatured === true,
  });
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: bySlug.row.id,
    action: mergeAction(
      input.action,
      bySlug.action === "unchanged" && registry.action === "unchanged"
        ? "unchanged"
        : bySlug.action === "insert" || registry.action === "insert"
          ? "insert"
          : "update",
    ),
  };
}

async function persistCompetitionSeason(
  input: PersistCanonicalInput,
): Promise<PersistCanonicalResult> {
  const competitionId = isUuid(input.merged.competitionId)
    ? input.merged.competitionId
    : null;
  const seasonLabel =
    asString(input.merged.seasonLabel) ?? asString(input.merged.label) ?? null;
  let seasonId = isUuid(input.merged.seasonId) ? input.merged.seasonId : null;
  if (!competitionId) {
    return { ok: false, reason: "missing_dependency", message: "competition_season requires competitionId" };
  }
  if (!seasonId) {
    if (!seasonLabel) {
      return {
        ok: false,
        reason: "invalid",
        message: "competition_season requires seasonId or seasonLabel",
      };
    }
    const parsed = parseSeasonLabel(seasonLabel);
    if (!parsed) {
      return { ok: false, reason: "invalid", message: `Unparseable season label: ${seasonLabel}` };
    }
    const season = await upsertSeasonByLabel({
      label: parsed.label,
      startYear: parsed.startYear,
      endYear: parsed.endYear,
    });
    seasonId = season.row.id;
  }
  if (!seasonId) {
    return { ok: false, reason: "invalid", message: "competition_season could not resolve seasonId" };
  }
  const seasonRow = seasonLabel ? await findSeasonByLabel(seasonLabel) : null;
  const seasonName = seasonRow?.label ?? seasonLabel ?? seasonId;
  const registryKey = `competition_season:${competitionId}:${seasonId}`;
  const existingRegistry = await findEntityByCanonicalKey(registryKey);
  const registry = existingRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "competition_season",
        canonicalKey: registryKey,
        displayName: asString(input.merged.name) ?? seasonName,
        metadata: { competitionId, seasonId },
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "competition_season",
          canonicalKey: registryKey,
          displayName: asString(input.merged.name) ?? seasonName,
          metadata: { competitionId, seasonId },
        }),
        action: "insert" as const,
      };
  const cs = await upsertCompetitionSeason({
    competitionId,
    seasonId,
    name: asString(input.merged.name),
    startDate: asString(input.merged.startDate),
    endDate: asString(input.merged.endDate),
    isCurrent: input.merged.isCurrent === true,
    rulesJson:
      input.merged.rulesJson && typeof input.merged.rulesJson === "object"
        ? (input.merged.rulesJson as Record<string, unknown>)
        : null,
  });
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: cs.row.id,
    action: mergeAction(
      input.action,
      cs.action === "unchanged" && registry.action === "unchanged" ? "unchanged" : cs.action,
    ),
  };
}

async function persistTeamKind(
  input: PersistCanonicalInput,
  defaultKind: "club" | "national",
  cache: PersistSessionCache = {
    countryIdByIso2: new Map(),
    registryByCanonicalKey: new Map(),
  },
): Promise<PersistCanonicalResult> {
  const name = asString(input.merged.name);
  if (!name) {
    return { ok: false, reason: "invalid", message: "team requires name" };
  }
  const slug = asString(input.merged.slug) ?? slugify(name);
  const teamKindRaw = asString(input.merged.teamKind);
  const teamKind: "club" | "national" =
    teamKindRaw === "national" || defaultKind === "national" ? "national" : "club";
  const entityKind = teamKind === "national" ? "national_team" : "club";
  const canonicalKey = `${entityKind}:${slug}`;
  let existingRegistry = cache.registryByCanonicalKey.get(canonicalKey);
  if (existingRegistry === undefined) {
    existingRegistry = await findEntityByCanonicalKey(canonicalKey);
    cache.registryByCanonicalKey.set(canonicalKey, existingRegistry);
  }
  const registry = existingRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind,
        canonicalKey,
        slug,
        displayName: name,
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind,
          canonicalKey,
          slug,
          displayName: name,
        }),
        action: "insert" as const,
      };
  cache.registryByCanonicalKey.set(canonicalKey, registry.row);
  const countryId = await resolveCountryIdCached(
    cache,
    isUuid(input.merged.countryId) ? input.merged.countryId : null,
    asString(input.merged.countryIso2),
  );
  const team = await upsertTeam({
    entityId: registry.row.id,
    teamKind,
    slug,
    name,
    shortName: asString(input.merged.shortName),
    countryId,
    confederationId: isUuid(input.merged.confederationId) ? input.merged.confederationId : null,
    status: asString(input.merged.status) ?? "active",
    foundedDate: asString(input.merged.foundedDate),
  });
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: team.row.id,
    action: mergeAction(
      input.action,
      team.action === "unchanged" && registry.action === "unchanged" ? "unchanged" : team.action,
    ),
  };
}

async function persistStadium(
  input: PersistCanonicalInput,
  cache: PersistSessionCache = {
    countryIdByIso2: new Map(),
    registryByCanonicalKey: new Map(),
  },
): Promise<PersistCanonicalResult> {
  const name = asString(input.merged.name);
  if (!name) {
    return { ok: false, reason: "invalid", message: "stadium requires name" };
  }
  const slug = asString(input.merged.slug) ?? slugify(name);
  const canonicalKey = `stadium:${slug}`;
  const existingRegistry = await findEntityByCanonicalKey(canonicalKey);
  const registry = existingRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "stadium",
        canonicalKey,
        slug,
        displayName: name,
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "stadium",
          canonicalKey,
          slug,
          displayName: name,
        }),
        action: "insert" as const,
      };
  const countryId = await resolveCountryIdCached(
    cache,
    isUuid(input.merged.countryId) ? input.merged.countryId : null,
    asString(input.merged.countryIso2),
  );
  const stadium = await upsertStadium({
    entityId: registry.row.id,
    slug,
    name,
    city: asString(input.merged.city),
    countryId,
    capacity: asInt(input.merged.capacity),
    openedDate: asString(input.merged.openedDate),
    latitude:
      typeof input.merged.latitude === "number" && Number.isFinite(input.merged.latitude)
        ? input.merged.latitude
        : null,
    longitude:
      typeof input.merged.longitude === "number" && Number.isFinite(input.merged.longitude)
        ? input.merged.longitude
        : null,
  });
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: stadium.row.id,
    action: mergeAction(
      input.action,
      stadium.action === "unchanged" && registry.action === "unchanged"
        ? "unchanged"
        : stadium.action,
    ),
  };
}

async function resolveMatchIdFromCanonical(canonicalId?: string): Promise<string | null> {
  if (!canonicalId) return null;
  const entity = await findEntityById(canonicalId);
  if (!entity) return null;
  const matchId = entity.metadata?.matchId;
  return typeof matchId === "string" && isUuid(matchId) ? matchId : null;
}

function buildMatchUpsertPayload(
  input: PersistCanonicalInput,
  matchId: string | null,
  allowFixtureMerge: boolean,
): MatchUpsertInput | PersistCanonicalResult {
  const competitionSeasonId = isUuid(input.merged.competitionSeasonId)
    ? input.merged.competitionSeasonId
    : null;
  const homeTeamId = isUuid(input.merged.homeTeamId) ? input.merged.homeTeamId : null;
  const awayTeamId = isUuid(input.merged.awayTeamId) ? input.merged.awayTeamId : null;
  if (!competitionSeasonId || !homeTeamId || !awayTeamId) {
    return {
      ok: false,
      reason: "missing_dependency",
      message: "match requires competitionSeasonId, homeTeamId, and awayTeamId",
    };
  }
  const statusRaw = asString(input.merged.status) ?? "scheduled";
  const status = normalizeMatchStatus(statusRaw) ?? "scheduled";
  const kickoffAt = parseKickoff(input.merged.kickoffAt);
  const kickoffWindow = kickoffAt ? kickoffHourWindow(kickoffAt) : null;
  return {
    matchId,
    competitionSeasonId,
    homeTeamId,
    awayTeamId,
    stageId: isUuid(input.merged.stageId) ? input.merged.stageId : null,
    stadiumId: isUuid(input.merged.stadiumId) ? input.merged.stadiumId : null,
    status,
    kickoffAt,
    kickoffPrecision: asString(input.merged.kickoffPrecision),
    matchday: asInt(input.merged.matchday),
    roundName: asString(input.merged.roundName),
    isNeutralVenue: input.merged.isNeutralVenue === true,
    attendance: asInt(input.merged.attendance),
    contentHash: input.contentHash,
    allowFixtureMerge,
    kickoffHourStart: kickoffWindow?.from ?? null,
    kickoffHourEnd: kickoffWindow?.to ?? null,
    scores: {
      homeScoreFt: asInt(input.merged.homeScoreFt),
      awayScoreFt: asInt(input.merged.awayScoreFt),
      homeScoreHt: asInt(input.merged.homeScoreHt),
      awayScoreHt: asInt(input.merged.awayScoreHt),
      homeScoreEt: asInt(input.merged.homeScoreEt),
      awayScoreEt: asInt(input.merged.awayScoreEt),
      homeScorePen: asInt(input.merged.homeScorePen),
      awayScorePen: asInt(input.merged.awayScorePen),
      winnerTeamId: isUuid(input.merged.winnerTeamId) ? input.merged.winnerTeamId : null,
    },
  };
}

async function finalizeMatchPersist(
  input: PersistCanonicalInput,
  upsert: MatchUpsertInput,
  lockKey: string,
): Promise<PersistCanonicalResult> {
  const written = await upsertMatchWithScores(upsert);
  const registry = await upsertEntityRegistryByCanonicalKey({
    entityKind: "match",
    canonicalKey: lockKey,
    displayName: `Match ${lockKey.slice(0, 48)}`,
    metadata: { matchId: written.row.id },
  });
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: written.row.id,
    action: mergeAction(input.action, written.action),
  };
}

async function persistMatch(
  input: PersistCanonicalInput,
  sql?: postgres.Sql,
): Promise<PersistCanonicalResult> {
  const competitionSeasonId = isUuid(input.merged.competitionSeasonId)
    ? input.merged.competitionSeasonId
  : null;
  const homeTeamId = isUuid(input.merged.homeTeamId) ? input.merged.homeTeamId : null;
  const awayTeamId = isUuid(input.merged.awayTeamId) ? input.merged.awayTeamId : null;
  if (!competitionSeasonId || !homeTeamId || !awayTeamId) {
    return {
      ok: false,
      reason: "missing_dependency",
      message: "match requires competitionSeasonId, homeTeamId, and awayTeamId",
    };
  }
  const kickoffAt = parseKickoff(input.merged.kickoffAt);
  const lockKey = buildMatchIdentityLockKey({
    competitionSeasonId,
    homeTeamId,
    awayTeamId,
    kickoffAt,
  });
  const allowFixtureMerge = kickoffAt != null;
  const matchId =
    (isUuid(input.merged.id) ? input.merged.id : null) ??
    (await resolveMatchIdFromCanonical(input.canonicalId));

  const run = async (): Promise<PersistCanonicalResult> => {
    const payload = buildMatchUpsertPayload(input, matchId, allowFixtureMerge);
    if ("ok" in payload && payload.ok === false) return payload;
    return finalizeMatchPersist(input, payload as MatchUpsertInput, lockKey);
  };

  if (sql) {
    // Critical: advisory lock + match upsert must share one postgres.js transaction.
    // getDb()/Neon HTTP is a different connection and would not observe the lock.
    return sql.begin(async (tx) => {
      const txClient = tx as unknown as postgres.Sql;
      await acquireMatchIdentityLock(txClient, lockKey);
      const payload = buildMatchUpsertPayload(input, matchId, allowFixtureMerge);
      if ("ok" in payload && payload.ok === false) return payload;
      const upsert = payload as MatchUpsertInput;
      let existingId: string | null = upsert.matchId ?? null;
      if (!existingId && upsert.allowFixtureMerge && upsert.kickoffHourStart && upsert.kickoffHourEnd) {
        const found = await txClient`
          select id from matches.matches
          where competition_season_id = ${upsert.competitionSeasonId}
            and home_team_id = ${upsert.homeTeamId}
            and away_team_id = ${upsert.awayTeamId}
            and kickoff_at >= ${upsert.kickoffHourStart.toISOString()}::timestamptz
            and kickoff_at <= ${upsert.kickoffHourEnd.toISOString()}::timestamptz
          limit 2
        `;
        if (found.length > 1) {
          return {
            ok: false,
            reason: "conflict",
            message: "Ambiguous fixture window match during locked upsert",
          };
        }
        if (found[0]) existingId = String(found[0].id);
      }
      if (existingId) {
        const cur = await txClient`
          select id, content_hash from matches.matches where id = ${existingId} limit 1
        `;
        if (cur[0] && String(cur[0].content_hash ?? "") === upsert.contentHash) {
          const registry = await upsertEntityRegistryByCanonicalKey({
            entityKind: "match",
            canonicalKey: lockKey,
            displayName: `Match ${lockKey.slice(0, 48)}`,
            metadata: { matchId: existingId },
          });
          return {
            ok: true,
            canonicalId: registry.row.id,
            domainId: existingId,
            action: "unchanged",
          };
        }
        await txClient`
          update matches.matches
          set status = ${upsert.status},
              kickoff_at = ${upsert.kickoffAt ? upsert.kickoffAt.toISOString() : null}::timestamptz,
              round_name = ${upsert.roundName ?? null},
              content_hash = ${upsert.contentHash ?? null},
              updated_at = now()
          where id = ${existingId}
        `;
        const registry = await upsertEntityRegistryByCanonicalKey({
          entityKind: "match",
          canonicalKey: lockKey,
          displayName: `Match ${lockKey.slice(0, 48)}`,
          metadata: { matchId: existingId },
        });
        return {
          ok: true,
          canonicalId: registry.row.id,
          domainId: existingId,
          action: "update",
        };
      }
      const inserted = await txClient`
        insert into matches.matches (
          competition_season_id, home_team_id, away_team_id, status, kickoff_at,
          round_name, is_neutral_venue, content_hash
        ) values (
          ${upsert.competitionSeasonId},
          ${upsert.homeTeamId},
          ${upsert.awayTeamId},
          ${upsert.status},
          ${upsert.kickoffAt ? upsert.kickoffAt.toISOString() : null}::timestamptz,
          ${upsert.roundName ?? null},
          ${upsert.isNeutralVenue ?? false},
          ${upsert.contentHash ?? null}
        )
        returning id
      `;
      const newId = String(inserted[0]!.id);
      await txClient`
        insert into matches.match_status_history (match_id, status, note)
        values (${newId}, ${upsert.status}, ${"created"})
      `;
      await txClient`
        insert into matches.match_scores (match_id)
        values (${newId})
        on conflict (match_id) do nothing
      `;
      const registry = await upsertEntityRegistryByCanonicalKey({
        entityKind: "match",
        canonicalKey: lockKey,
        displayName: `Match ${lockKey.slice(0, 48)}`,
        metadata: { matchId: newId },
      });
      return {
        ok: true,
        canonicalId: registry.row.id,
        domainId: newId,
        action: "insert",
      };
    });
  }

  const distKey = `ingest:${lockKey}`;
  const owner = `persist:${crypto.randomUUID()}`;
  const acquired = await tryAcquireDistributedLock(distKey, owner, 30_000);
  if (!acquired) {
    return {
      ok: false,
      reason: "conflict",
      message:
        "Could not acquire match identity lock — pass options.sql for transactional advisory locks",
    };
  }
  try {
    return await run();
  } finally {
    await releaseDistributedLock(distKey, owner);
  }
}

async function persistParticipation(
  input: PersistCanonicalInput,
): Promise<PersistCanonicalResult> {
  const competitionSeasonId = isUuid(input.merged.competitionSeasonId)
    ? input.merged.competitionSeasonId
    : null;
  const teamId = isUuid(input.merged.teamId) ? input.merged.teamId : null;
  if (!competitionSeasonId || !teamId) {
    return {
      ok: false,
      reason: "missing_dependency",
      message: "participation requires competitionSeasonId and teamId",
    };
  }
  const participant = await upsertCompetitionParticipant({
    competitionSeasonId,
    teamId,
    groupId: isUuid(input.merged.groupId) ? input.merged.groupId : null,
    seed: asInt(input.merged.seed),
    status: asString(input.merged.status) ?? "active",
  });
  const registryKey = `participation:${competitionSeasonId}:${teamId}`;
  const existing = await findEntityByCanonicalKey(registryKey);
  const registry = existing
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "participation",
        canonicalKey: registryKey,
        metadata: {
          competitionSeasonId,
          teamId,
          competitionParticipantId: participant.row.id,
        },
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "participation",
          canonicalKey: registryKey,
          metadata: {
            competitionSeasonId,
            teamId,
            competitionParticipantId: participant.row.id,
          },
        }),
        action: "insert" as const,
      };
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: participant.row.id,
    action: mergeAction(input.action, participant.action),
  };
}

export type PersistSessionCache = {
  countryIdByIso2: Map<string, string | null>;
  /** Avoids repeated registry SELECT by canonical key within one import session. */
  registryByCanonicalKey: Map<string, Awaited<ReturnType<typeof findEntityByCanonicalKey>>>;
};

async function resolveCountryIdCached(
  cache: PersistSessionCache,
  countryId: string | null,
  countryIso2: string | null,
): Promise<string | null> {
  if (countryId) return countryId;
  if (!countryIso2) return null;
  const key = countryIso2.toUpperCase();
  if (cache.countryIdByIso2.has(key)) return cache.countryIdByIso2.get(key) ?? null;
  const row = await countriesRepo.findCountryByIso2(key);
  const id = row?.id ?? null;
  cache.countryIdByIso2.set(key, id);
  return id;
}

export function createProductionPersistCanonical(options?: {
  sql?: postgres.Sql;
  /** Reuse across a batch to avoid repeated country ISO2 lookups. */
  cache?: PersistSessionCache;
}): {
  persistCanonical: (input: PersistCanonicalInput) => Promise<PersistCanonicalResult>;
  supportedEntityKinds: readonly string[];
  cache: PersistSessionCache;
} {
  const sql = options?.sql;
  const cache: PersistSessionCache =
    options?.cache ?? { countryIdByIso2: new Map(), registryByCanonicalKey: new Map() };

  async function persistCanonical(input: PersistCanonicalInput): Promise<PersistCanonicalResult> {
    const kind = input.entityKind;
    if (UNSUPPORTED_ENTITY_KINDS.has(kind)) {
      return { ok: false, reason: "unsupported", message: `Entity kind not supported: ${kind}` };
    }
    if (!SUPPORTED_ENTITY_KINDS.includes(kind as (typeof SUPPORTED_ENTITY_KINDS)[number])) {
      return { ok: false, reason: "unsupported", message: `Entity kind not supported: ${kind}` };
    }

    switch (kind) {
      case "country":
        return persistCountry(input);
      case "region":
        return persistRegion(input);
      case "competition":
        return persistCompetition(input);
      case "competition_season":
        return persistCompetitionSeason(input);
      case "club":
        return persistTeamKind(input, "club", cache);
      case "national_team":
        return persistTeamKind(input, "national", cache);
      case "team":
        return persistTeamKind(input, "club", cache);
      case "stadium":
        return persistStadium(input, cache);
      case "match":
        return persistMatch(input, sql);
      case "participation":
        return persistParticipation(input);
      default:
        return { ok: false, reason: "unsupported", message: `Entity kind not supported: ${kind}` };
    }
  }

  return {
    persistCanonical,
    supportedEntityKinds: SUPPORTED_ENTITY_KINDS,
    cache,
  };
}