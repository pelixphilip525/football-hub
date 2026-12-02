/**
 * Phase 6.1.1 — repair missing core.club_profiles for club-type teams.
 * Recovers website + venueStadiumId from cached FD payloads and stored
 * external_entity_ids (venue:{code}:{teamId}). No new API requests.
 */
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type postgres from "postgres";

export type ClubProfileRepairCounts = {
  existingClubTeams: number;
  existingProfiles: number;
  missingProfiles: number;
  recoverableWebsite: number;
  recoverableStadium: number;
  recoverableCity: number;
  inserted: number;
  updated: number;
  unchanged: number;
  failed: number;
};

export type ClubProfileRepairPlanRow = {
  teamId: string;
  teamName: string;
  entityId: string;
  websiteUrl: string | null;
  venueStadiumId: string | null;
  city: string | null;
  hasProfile: boolean;
};

export type ClubProfileRepairResult = {
  ok: boolean;
  dryRun: boolean;
  target: "test" | "primary";
  hostFingerprint: string;
  databaseName: string;
  batchSize: number;
  counts: ClubProfileRepairCounts;
  planned: ClubProfileRepairPlanRow[];
  estimatedStorageBytes: number;
  message?: string;
};

export type FdTeamMeta = {
  externalId: string;
  websiteUrl: string | null;
  city: string | null;
};

/** Load website (and optional city) from cached Phase 6.1 FD team payloads. */
export async function loadFdTeamMetaFromCache(
  cacheDir = join(process.cwd(), ".tmp", "phase61-payloads"),
): Promise<Map<string, FdTeamMeta>> {
  const map = new Map<string, FdTeamMeta>();
  let files: string[] = [];
  try {
    files = await readdir(cacheDir);
  } catch {
    return map;
  }
  for (const file of files) {
    if (!file.startsWith("fd_teams_") || !file.endsWith(".json")) continue;
    const raw = JSON.parse(await readFile(join(cacheDir, file), "utf8")) as {
      data?: { teams?: Array<Record<string, unknown>> };
    };
    const teams = raw.data?.teams ?? [];
    for (const t of teams) {
      const id = t.id != null ? String(t.id) : "";
      if (!id) continue;
      const website =
        typeof t.website === "string" && t.website.trim() ? t.website.trim() : null;
      map.set(id, {
        externalId: id,
        websiteUrl: website,
        city: null,
      });
    }
  }
  return map;
}

export async function collectClubProfileRepairPlan(
  sql: postgres.Sql,
  fdMeta: Map<string, FdTeamMeta>,
): Promise<{
  counts: Omit<
    ClubProfileRepairCounts,
    "inserted" | "updated" | "unchanged" | "failed"
  >;
  rows: ClubProfileRepairPlanRow[];
}> {
  const summary = await sql<
    { clubs: number; profiles: number; missing: number }[]
  >`
    select
      (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
      (select count(*)::int from core.club_profiles) as profiles,
      (
        select count(*)::int
        from core.teams t
        where t.team_kind = 'club'
          and t.is_archived = false
          and not exists (
            select 1 from core.club_profiles cp where cp.team_id = t.id
          )
      ) as missing
  `;

  const clubs = Number(summary[0]?.clubs ?? 0);
  const profiles = Number(summary[0]?.profiles ?? 0);
  const missing = Number(summary[0]?.missing ?? 0);

  const candidates = await sql<
    {
      team_id: string;
      team_name: string;
      entity_id: string;
      has_profile: boolean;
      website_url: string | null;
      venue_stadium_id: string | null;
      city: string | null;
      fd_external_id: string | null;
      linked_stadium_id: string | null;
      linked_stadium_city: string | null;
    }[]
  >`
    select
      t.id as team_id,
      t.name as team_name,
      t.entity_id as entity_id,
      (cp.team_id is not null) as has_profile,
      cp.website_url,
      cp.venue_stadium_id,
      cp.city,
      ce.external_id as fd_external_id,
      st.id as linked_stadium_id,
      st.city as linked_stadium_city
    from core.teams t
    left join core.club_profiles cp on cp.team_id = t.id
    left join ingestion.external_entity_ids ce
      on ce.canonical_entity_id = t.entity_id
     and ce.entity_kind = 'club'
     and ce.provider_code = 'football_data'
    left join lateral (
      select s.id, s.city
      from ingestion.external_entity_ids se
      join core.stadiums s on s.entity_id = se.canonical_entity_id
      where se.provider_code = 'football_data'
        and se.entity_kind = 'stadium'
        and ce.external_id is not null
        and se.external_id like 'venue:%:' || ce.external_id
      order by s.id
      limit 1
    ) st on true
    where t.team_kind = 'club'
      and t.is_archived = false
    order by t.name
  `;

  const rows: ClubProfileRepairPlanRow[] = [];
  let recoverableWebsite = 0;
  let recoverableStadium = 0;
  let recoverableCity = 0;

  for (const c of candidates) {
    const fd = c.fd_external_id ? fdMeta.get(String(c.fd_external_id)) : undefined;
    const websiteFromCache = fd?.websiteUrl ?? null;
    const websiteUrl =
      (c.website_url && c.website_url.trim()) || websiteFromCache || null;
    const venueStadiumId = c.venue_stadium_id ?? c.linked_stadium_id ?? null;
    // Do not invent city from address/name. Only use explicit profile city or
    // stadium.city when a provenance-linked stadium exists.
    const city = c.city ?? (venueStadiumId ? c.linked_stadium_city : null) ?? null;

    // Recovery stats: only for club teams missing a profile row.
    if (!c.has_profile) {
      if (websiteFromCache) recoverableWebsite += 1;
      if (c.linked_stadium_id) recoverableStadium += 1;
      if (city) recoverableCity += 1;
    }

    rows.push({
      teamId: String(c.team_id),
      teamName: String(c.team_name),
      entityId: String(c.entity_id),
      websiteUrl,
      venueStadiumId: venueStadiumId ? String(venueStadiumId) : null,
      city: city ? String(city) : null,
      hasProfile: Boolean(c.has_profile),
    });
  }

  return {
    counts: {
      existingClubTeams: clubs,
      existingProfiles: profiles,
      missingProfiles: missing,
      recoverableWebsite,
      recoverableStadium,
      recoverableCity,
    },
    rows,
  };
}

export async function applyClubProfileRepair(input: {
  sql: postgres.Sql;
  rows: ClubProfileRepairPlanRow[];
  dryRun: boolean;
  batchSize?: number;
}): Promise<Pick<ClubProfileRepairCounts, "inserted" | "updated" | "unchanged" | "failed">> {
  const batchSize = Math.max(1, Math.min(input.batchSize ?? 50, 100));
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let failed = 0;

  if (input.dryRun) {
    for (const row of input.rows) {
      if (!row.hasProfile) {
        inserted += 1;
        continue;
      }
      // Existing profile: would update only when recovered metadata fills a null.
      // Exact merge is applied against live rows in non-dry-run; for dry-run we
      // treat presence of recoverable fields on already-profiled rows as update
      // only when the plan row carries values (collect already merged live+cache).
      const wouldFill =
        Boolean(row.websiteUrl) || Boolean(row.venueStadiumId) || Boolean(row.city);
      // Without re-reading, assume already-complete profiles stay unchanged.
      if (wouldFill && !row.hasProfile) updated += 1;
      else unchanged += 1;
    }
    return { inserted, updated, unchanged, failed: 0 };
  }

  for (let i = 0; i < input.rows.length; i += batchSize) {
    const batch = input.rows.slice(i, i + batchSize);
    try {
      await input.sql.begin(async (tx) => {
        for (const row of batch) {
          const existing = await tx<
            {
              team_id: string;
              city: string | null;
              venue_stadium_id: string | null;
              website_url: string | null;
            }[]
          >`
            select team_id, city, venue_stadium_id, website_url
            from core.club_profiles
            where team_id = ${row.teamId}::uuid
            limit 1
          `;
          if (!existing[0]) {
            await tx`
              insert into core.club_profiles (team_id, city, venue_stadium_id, website_url)
              values (
                ${row.teamId}::uuid,
                ${row.city},
                ${row.venueStadiumId}::uuid,
                ${row.websiteUrl}
              )
            `;
            inserted += 1;
            continue;
          }
          const prev = existing[0];
          const nextCity = prev.city ?? row.city;
          const nextVenue = prev.venue_stadium_id ?? row.venueStadiumId;
          const nextWebsite = prev.website_url ?? row.websiteUrl;
          if (
            (prev.city ?? null) === (nextCity ?? null) &&
            (prev.venue_stadium_id ?? null) === (nextVenue ?? null) &&
            (prev.website_url ?? null) === (nextWebsite ?? null)
          ) {
            unchanged += 1;
            continue;
          }
          await tx`
            update core.club_profiles
            set city = ${nextCity},
                venue_stadium_id = ${nextVenue}::uuid,
                website_url = ${nextWebsite},
                updated_at = now()
            where team_id = ${row.teamId}::uuid
          `;
          updated += 1;
        }
      });
    } catch {
      failed += batch.length;
    }
  }

  return { inserted, updated, unchanged, failed };
}

/** ~200 bytes per new profile row (rough) for dry-run storage estimate. */
export function estimateClubProfileStorageBytes(newProfiles: number): number {
  return newProfiles * 200;
}

export function fingerprintPlan(rows: ClubProfileRepairPlanRow[]): string {
  const h = createHash("sha256");
  for (const r of rows) {
    h.update(
      `${r.teamId}|${r.websiteUrl ?? ""}|${r.venueStadiumId ?? ""}|${r.city ?? ""}\n`,
    );
  }
  return h.digest("hex");
}
