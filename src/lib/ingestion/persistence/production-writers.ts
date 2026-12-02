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
  findEntitiesByCanonicalKeys,
  findEntityByCanonicalKey,
  findEntityById,
  upsertEntityRegistryByCanonicalKey,
} from "@/lib/db/repositories/entity-registry";
import { upsertMatchWithScores, type MatchUpsertInput } from "@/lib/db/repositories/matches";
import { upsertClubProfile } from "@/lib/db/repositories/club-profiles";
import { upsertStadium } from "@/lib/db/repositories/stadiums";
import { upsertTeam } from "@/lib/db/repositories/teams";
import {
  upsertPlayer,
  upsertPlayerNationality,
  upsertPlayerPosition,
  upsertPlayerSeasonMembership,
} from "@/lib/db/repositories/players";
import {
  upsertCoach,
  upsertCoachAppointment,
  upsertCoachNationality,
} from "@/lib/db/repositories/coaches";
import { parseSeasonLabel, normalizeMatchStatus } from "../normalizers/shared";
import {
  buildCompetitionIdentity,
  choosePresentationSlug,
} from "../competition-identity";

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
  "player",
  "coach",
  "player_membership",
  "coach_appointment",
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

  // Country-qualified identity — never key solely by unqualified name slug.
  const identity = buildCompetitionIdentity({
    name,
    competitionType,
    countryIso2: asString(input.merged.countryIso2),
    associationCode: asString(input.merged.associationCode),
    gender: asString(input.merged.gender),
    presentationSlug: asString(input.merged.slug),
    shortName: asString(input.merged.shortName),
  });

  const canonicalKey = identity.canonicalKey;
  const existingRegistry = await findEntityByCanonicalKey(canonicalKey);

  // Preserve existing presentation slug (and UUID) when this canonical already exists.
  const slug = choosePresentationSlug({
    identity,
    existingSlugForCanonical: existingRegistry?.slug ?? null,
    preferExisting: Boolean(existingRegistry?.slug),
  });

  // Legacy fallback: if an unqualified competition:slug registry exists from Phase 6.1/6.2,
  // reuse that entity UUID rather than creating a duplicate (no production UUID changes).
  let legacyRegistry = existingRegistry;
  if (!legacyRegistry && asString(input.merged.slug)) {
    const legacyKey = `competition:${asString(input.merged.slug)}`;
    if (legacyKey !== canonicalKey) {
      legacyRegistry = await findEntityByCanonicalKey(legacyKey);
    }
  }
  if (!legacyRegistry) {
    const byPresentation = await findCompetitionBySlug(slug);
    if (byPresentation) {
      legacyRegistry = await findEntityById(byPresentation.entityId);
    }
  }

  const registry = legacyRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "competition",
        // Prefer migrating toward qualified key when writing new registry rows via upsert
        // of the known entity — upsert by the key we resolved.
        canonicalKey: legacyRegistry.canonicalKey,
        slug: legacyRegistry.slug,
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

  const presentationSlug = legacyRegistry?.slug ?? slug;
  const slugOwner = await findCompetitionBySlug(presentationSlug);
  if (slugOwner && slugOwner.entityId !== registry.row.id) {
    return {
      ok: false,
      reason: "conflict",
      message:
        "Competition presentation slug is already linked to a different canonical entity — supply a country-qualified slug",
    };
  }
  const bySlug = await upsertCompetition({
    entityId: registry.row.id,
    slug: presentationSlug,
    name,
    competitionType,
    shortName: asString(input.merged.shortName),
    format: asString(input.merged.format),
    countryId: isUuid(input.merged.countryId) ? input.merged.countryId : null,
    confederationId: isUuid(input.merged.confederationId) ? input.merged.confederationId : null,
    gender: asString(input.merged.gender) ?? identity.gender,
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
  cache: PersistSessionCache = createPersistSessionCache(),
  sql?: postgres.Sql,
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

  const teamValues = {
    entityId: registry.row.id,
    teamKind,
    slug,
    name,
    shortName: asString(input.merged.shortName),
    countryId,
    confederationId: isUuid(input.merged.confederationId) ? input.merged.confederationId : null,
    status: asString(input.merged.status) ?? "active",
    foundedDate: asString(input.merged.foundedDate),
  };

  const profileCity = asString(input.merged.city);
  const profileWebsite = asString(input.merged.websiteUrl ?? input.merged.website);
  const profileVenueId = isUuid(input.merged.venueStadiumId)
    ? input.merged.venueStadiumId
    : null;

  let teamAction: "insert" | "update" | "unchanged" = "unchanged";
  let profileAction: "insert" | "update" | "unchanged" = "unchanged";
  let teamId: string;

  if (sql && teamKind === "club") {
    const txResult = await sql.begin(async (tx) => {
      const existingTeam = await tx<{
        id: string;
        team_kind: string;
        slug: string;
        name: string;
        short_name: string | null;
        country_id: string | null;
        confederation_id: string | null;
        status: string;
        founded_date: string | null;
      }[]>`
        select id, team_kind, slug, name, short_name, country_id, confederation_id, status, founded_date
        from core.teams
        where entity_id = ${teamValues.entityId}::uuid
           or slug = ${teamValues.slug}
        order by case when entity_id = ${teamValues.entityId}::uuid then 0 else 1 end
        limit 1
      `;

      let resolvedTeamId: string;
      let tAction: "insert" | "update" | "unchanged";
      if (existingTeam[0]) {
        const row = existingTeam[0];
        const unchanged =
          row.team_kind === teamValues.teamKind &&
          row.slug === teamValues.slug &&
          row.name === teamValues.name &&
          (row.short_name ?? null) === (teamValues.shortName ?? null) &&
          (row.country_id ?? null) === (teamValues.countryId ?? null) &&
          (row.confederation_id ?? null) === (teamValues.confederationId ?? null) &&
          row.status === teamValues.status &&
          (row.founded_date ?? null) === (teamValues.foundedDate ?? null);
        if (unchanged) {
          resolvedTeamId = String(row.id);
          tAction = "unchanged";
        } else {
          const updated = await tx<{ id: string }[]>`
            update core.teams
            set entity_id = ${teamValues.entityId}::uuid,
                team_kind = ${teamValues.teamKind},
                slug = ${teamValues.slug},
                name = ${teamValues.name},
                short_name = ${teamValues.shortName},
                country_id = ${teamValues.countryId}::uuid,
                confederation_id = ${teamValues.confederationId}::uuid,
                status = ${teamValues.status},
                founded_date = ${teamValues.foundedDate},
                updated_at = now()
            where id = ${row.id}::uuid
            returning id
          `;
          resolvedTeamId = String(updated[0]!.id);
          tAction = "update";
        }
      } else {
        const inserted = await tx<{ id: string }[]>`
          insert into core.teams (
            entity_id, team_kind, slug, name, short_name, country_id, confederation_id, status, founded_date
          ) values (
            ${teamValues.entityId}::uuid,
            ${teamValues.teamKind},
            ${teamValues.slug},
            ${teamValues.name},
            ${teamValues.shortName},
            ${teamValues.countryId}::uuid,
            ${teamValues.confederationId}::uuid,
            ${teamValues.status},
            ${teamValues.foundedDate}
          )
          returning id
        `;
        resolvedTeamId = String(inserted[0]!.id);
        tAction = "insert";
      }

      const existingProfile = await tx<{
        team_id: string;
        city: string | null;
        venue_stadium_id: string | null;
        website_url: string | null;
      }[]>`
        select team_id, city, venue_stadium_id, website_url
        from core.club_profiles
        where team_id = ${resolvedTeamId}::uuid
        limit 1
      `;

      let pAction: "insert" | "update" | "unchanged";
      if (!existingProfile[0]) {
        await tx`
          insert into core.club_profiles (team_id, city, venue_stadium_id, website_url)
          values (
            ${resolvedTeamId}::uuid,
            ${profileCity},
            ${profileVenueId}::uuid,
            ${profileWebsite}
          )
        `;
        pAction = "insert";
      } else {
        const prev = existingProfile[0];
        const nextCity = profileCity ?? prev.city;
        const nextVenue = profileVenueId ?? prev.venue_stadium_id;
        const nextWebsite = profileWebsite ?? prev.website_url;
        if (
          (prev.city ?? null) === (nextCity ?? null) &&
          (prev.venue_stadium_id ?? null) === (nextVenue ?? null) &&
          (prev.website_url ?? null) === (nextWebsite ?? null)
        ) {
          pAction = "unchanged";
        } else {
          await tx`
            update core.club_profiles
            set city = ${nextCity},
                venue_stadium_id = ${nextVenue}::uuid,
                website_url = ${nextWebsite},
                updated_at = now()
            where team_id = ${resolvedTeamId}::uuid
          `;
          pAction = "update";
        }
      }

      return { teamId: resolvedTeamId, teamAction: tAction, profileAction: pAction };
    });
    teamId = txResult.teamId;
    teamAction = txResult.teamAction;
    profileAction = txResult.profileAction;
  } else {
    const team = await upsertTeam(teamValues);
    teamId = team.row.id;
    teamAction = team.action;
    if (teamKind === "club") {
      const profile = await upsertClubProfile({
        teamId,
        city: profileCity,
        websiteUrl: profileWebsite,
        venueStadiumId: profileVenueId,
        preserveExistingNullables: true,
      });
      profileAction = profile.action;
    }
  }

  const actions: Array<"insert" | "update" | "unchanged"> = [registry.action, teamAction];
  if (teamKind === "club") actions.push(profileAction);
  const domainAction: "insert" | "update" | "unchanged" = actions.includes("insert")
    ? "insert"
    : actions.includes("update")
      ? "update"
      : "unchanged";

  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: teamId,
    action: mergeAction(input.action, domainAction),
  };
}

async function persistStadium(
  input: PersistCanonicalInput,
  cache: PersistSessionCache = createPersistSessionCache(),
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
  cache.stadiumIdBySlug.set(slug, stadium.row.id);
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
        insert into matches.match_scores (
          match_id,
          home_score_ft, away_score_ft,
          home_score_ht, away_score_ht,
          home_score_et, away_score_et,
          home_score_pen, away_score_pen,
          winner_team_id
        ) values (
          ${newId},
          ${upsert.scores?.homeScoreFt ?? null},
          ${upsert.scores?.awayScoreFt ?? null},
          ${upsert.scores?.homeScoreHt ?? null},
          ${upsert.scores?.awayScoreHt ?? null},
          ${upsert.scores?.homeScoreEt ?? null},
          ${upsert.scores?.awayScoreEt ?? null},
          ${upsert.scores?.homeScorePen ?? null},
          ${upsert.scores?.awayScorePen ?? null},
          ${upsert.scores?.winnerTeamId ?? null}
        )
        on conflict (match_id) do update set
          home_score_ft = excluded.home_score_ft,
          away_score_ft = excluded.away_score_ft,
          home_score_ht = excluded.home_score_ht,
          away_score_ht = excluded.away_score_ht,
          home_score_et = excluded.home_score_et,
          away_score_et = excluded.away_score_et,
          home_score_pen = excluded.home_score_pen,
          away_score_pen = excluded.away_score_pen,
          winner_team_id = excluded.winner_team_id,
          updated_at = now()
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

async function persistPlayer(
  input: PersistCanonicalInput,
  cache: PersistSessionCache,
): Promise<PersistCanonicalResult> {
  const fullName = asString(input.merged.fullName) ?? asString(input.merged.name);
  const displayName =
    asString(input.merged.displayName) ?? fullName;
  if (!fullName || !displayName) {
    return { ok: false, reason: "invalid", message: "player requires fullName" };
  }
  const slug = asString(input.merged.slug) ?? slugify(displayName);
  const dob = asString(input.merged.dateOfBirth);
  // Slug alone is not identity — include DOB fragment when present to reduce collisions
  const canonicalKey = dob
    ? `player:${slug}:${dob}`
    : `player:${slug}:unknown-dob`;

  let existingRegistry = cache.registryByCanonicalKey.get(canonicalKey);
  if (existingRegistry === undefined) {
    existingRegistry = await findEntityByCanonicalKey(canonicalKey);
    cache.registryByCanonicalKey.set(canonicalKey, existingRegistry);
  }
  const registry = existingRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "player",
        canonicalKey,
        slug,
        displayName,
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "player",
          canonicalKey,
          slug,
          displayName,
        }),
        action: "insert" as const,
      };
  cache.registryByCanonicalKey.set(canonicalKey, registry.row);

  const player = await upsertPlayer({
    entityId: registry.row.id,
    slug,
    fullName,
    displayName,
    dateOfBirth: dob,
    placeOfBirth: asString(input.merged.placeOfBirth),
    heightCm: asInt(input.merged.heightCm),
    weightKg: asInt(input.merged.weightKg),
    preferredFoot: asString(input.merged.preferredFoot),
    status: asString(input.merged.status) ?? "active",
  });

  // Nationalities — optional; missing countries do not fail the player write
  const nationalityIso2 = input.merged.nationalityIso2;
  const isoList = Array.isArray(nationalityIso2)
    ? nationalityIso2.map((v) => String(v))
    : asString(nationalityIso2)
      ? [asString(nationalityIso2)!]
      : [];
  for (let i = 0; i < isoList.length; i++) {
    const countryId = await resolveCountryIdCached(cache, null, isoList[i]!);
    if (countryId) {
      await upsertPlayerNationality({
        playerId: player.row.id,
        countryId,
        isPrimary: i === 0,
      });
    }
  }

  const primaryPos = asString(input.merged.primaryPositionCode);
  if (primaryPos) {
    await upsertPlayerPosition({
      playerId: player.row.id,
      positionCode: primaryPos,
      isPrimary: true,
    });
  }
  const secondary = input.merged.secondaryPositionCodes;
  if (Array.isArray(secondary)) {
    for (const code of secondary) {
      const c = asString(code);
      if (c) {
        await upsertPlayerPosition({
          playerId: player.row.id,
          positionCode: c,
          isPrimary: false,
        });
      }
    }
  }

  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: player.row.id,
    action: mergeAction(input.action, player.action),
  };
}

async function persistCoach(
  input: PersistCanonicalInput,
  cache: PersistSessionCache,
): Promise<PersistCanonicalResult> {
  const fullName = asString(input.merged.fullName) ?? asString(input.merged.name);
  const displayName = asString(input.merged.displayName) ?? fullName;
  if (!fullName || !displayName) {
    return { ok: false, reason: "invalid", message: "coach requires fullName" };
  }
  const slug = asString(input.merged.slug) ?? slugify(displayName);
  const dob = asString(input.merged.dateOfBirth);
  const canonicalKey = dob ? `coach:${slug}:${dob}` : `coach:${slug}:unknown-dob`;

  let existingRegistry = cache.registryByCanonicalKey.get(canonicalKey);
  if (existingRegistry === undefined) {
    existingRegistry = await findEntityByCanonicalKey(canonicalKey);
    cache.registryByCanonicalKey.set(canonicalKey, existingRegistry);
  }
  const registry = existingRegistry
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "coach",
        canonicalKey,
        slug,
        displayName,
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "coach",
          canonicalKey,
          slug,
          displayName,
        }),
        action: "insert" as const,
      };
  cache.registryByCanonicalKey.set(canonicalKey, registry.row);

  const coach = await upsertCoach({
    entityId: registry.row.id,
    slug,
    fullName,
    displayName,
    dateOfBirth: dob,
    status: asString(input.merged.status) ?? "active",
  });

  const nationalityIso2 = input.merged.nationalityIso2;
  const isoList = Array.isArray(nationalityIso2)
    ? nationalityIso2.map((v) => String(v))
    : asString(nationalityIso2)
      ? [asString(nationalityIso2)!]
      : [];
  for (let i = 0; i < isoList.length; i++) {
    const countryId = await resolveCountryIdCached(cache, null, isoList[i]!);
    if (countryId) {
      await upsertCoachNationality({
        coachId: coach.row.id,
        countryId,
        isPrimary: i === 0,
      });
    }
  }

  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: coach.row.id,
    action: mergeAction(input.action, coach.action),
  };
}

async function persistPlayerMembership(
  input: PersistCanonicalInput,
): Promise<PersistCanonicalResult> {
  const playerId = isUuid(input.merged.playerId) ? input.merged.playerId : null;
  const teamId = isUuid(input.merged.teamId) ? input.merged.teamId : null;
  const startDate = asString(input.merged.startDate);
  if (!playerId || !teamId || !startDate) {
    return {
      ok: false,
      reason: "missing_dependency",
      message: "player_membership requires playerId, teamId, and startDate",
    };
  }
  const membership = await upsertPlayerSeasonMembership({
    playerId,
    teamId,
    competitionSeasonId: isUuid(input.merged.competitionSeasonId)
      ? input.merged.competitionSeasonId
      : null,
    shirtNumber: asInt(input.merged.shirtNumber ?? input.merged.squadNumber),
    role: asString(input.merged.role) ?? "player",
    startDate,
    endDate: asString(input.merged.endDate),
  });
  const registryKey = `player_membership:${playerId}:${teamId}:${startDate}`;
  const existing = await findEntityByCanonicalKey(registryKey);
  const registry = existing
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "player_membership",
        canonicalKey: registryKey,
        metadata: { membershipId: membership.row.id },
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "player_membership",
          canonicalKey: registryKey,
          metadata: { membershipId: membership.row.id },
        }),
        action: "insert" as const,
      };
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: membership.row.id,
    action: mergeAction(input.action, membership.action),
  };
}

async function persistCoachAppointmentEntity(
  input: PersistCanonicalInput,
): Promise<PersistCanonicalResult> {
  const coachId = isUuid(input.merged.coachId) ? input.merged.coachId : null;
  const teamId = isUuid(input.merged.teamId) ? input.merged.teamId : null;
  const startDate = asString(input.merged.startDate);
  if (!coachId || !teamId || !startDate) {
    return {
      ok: false,
      reason: "missing_dependency",
      message: "coach_appointment requires coachId, teamId, and startDate",
    };
  }
  const appointment = await upsertCoachAppointment({
    coachId,
    teamId,
    role: asString(input.merged.role) ?? "head_coach",
    startDate,
    endDate: asString(input.merged.endDate),
  });
  const registryKey = `coach_appointment:${coachId}:${teamId}:${startDate}`;
  const existing = await findEntityByCanonicalKey(registryKey);
  const registry = existing
    ? await upsertEntityRegistryByCanonicalKey({
        entityKind: "coach_appointment",
        canonicalKey: registryKey,
        metadata: { appointmentId: appointment.row.id },
      })
    : {
        row: await createEntityRegistryRow({
          id: isUuid(input.canonicalId) ? input.canonicalId : undefined,
          entityKind: "coach_appointment",
          canonicalKey: registryKey,
          metadata: { appointmentId: appointment.row.id },
        }),
        action: "insert" as const,
      };
  return {
    ok: true,
    canonicalId: registry.row.id,
    domainId: appointment.row.id,
    action: mergeAction(input.action, appointment.action),
  };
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

type RegistryCacheRow = NonNullable<
  Awaited<ReturnType<typeof findEntityByCanonicalKey>>
>;

export type PersistSessionCache = {
  countryIdByIso2: Map<string, string | null>;
  /** Avoids repeated registry SELECT by canonical key within one import session. */
  registryByCanonicalKey: Map<string, RegistryCacheRow | null>;
  /** Stadium domain id by slug — avoids repeated stadium SELECT within a session. */
  stadiumIdBySlug: Map<string, string>;
};

export function createPersistSessionCache(): PersistSessionCache {
  return {
    countryIdByIso2: new Map(),
    registryByCanonicalKey: new Map(),
    stadiumIdBySlug: new Map(),
  };
}

/** Warm registry cache with one batched lookup before a club/stadium batch. */
export async function warmRegistryCache(
  cache: PersistSessionCache,
  canonicalKeys: string[],
): Promise<number> {
  const missing = canonicalKeys.filter((k) => !cache.registryByCanonicalKey.has(k));
  if (missing.length === 0) return 0;
  const rows = await findEntitiesByCanonicalKeys(missing);
  for (const row of rows) {
    cache.registryByCanonicalKey.set(row.canonicalKey, row);
  }
  for (const key of missing) {
    if (!cache.registryByCanonicalKey.has(key)) {
      cache.registryByCanonicalKey.set(key, null);
    }
  }
  return rows.length;
}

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
  const cache: PersistSessionCache = options?.cache ?? createPersistSessionCache();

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
        return persistTeamKind(input, "club", cache, sql);
      case "national_team":
        return persistTeamKind(input, "national", cache, sql);
      case "team":
        return persistTeamKind(input, "club", cache, sql);
      case "stadium":
        return persistStadium(input, cache);
      case "match":
        return persistMatch(input, sql);
      case "participation":
        return persistParticipation(input);
      case "player":
        return persistPlayer(input, cache);
      case "coach":
        return persistCoach(input, cache);
      case "player_membership":
        return persistPlayerMembership(input);
      case "coach_appointment":
        return persistCoachAppointmentEntity(input);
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