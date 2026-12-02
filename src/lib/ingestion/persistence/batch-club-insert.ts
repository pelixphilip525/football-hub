/**
 * Bounded multi-row club + profile insert for high-throughput imports.
 * Uses one postgres.js transaction per batch. Preserves UUID stability when
 * entity_id is supplied; creates registry rows when missing.
 */
import type postgres from "postgres";
import { slugify } from "./production-writers";

export type ClubBatchRow = {
  name: string;
  slug?: string;
  shortName?: string | null;
  countryId?: string | null;
  websiteUrl?: string | null;
  city?: string | null;
  venueStadiumId?: string | null;
  /** Optional pre-allocated entity UUID */
  entityId?: string;
};

export type ClubBatchResult = {
  insertedTeams: number;
  insertedProfiles: number;
  unchanged: number;
  failed: number;
  teamIds: string[];
  elapsedMs: number;
};

export async function batchInsertClubsWithProfiles(input: {
  sql: postgres.Sql;
  rows: ClubBatchRow[];
}): Promise<ClubBatchResult> {
  const t0 = performance.now();
  let insertedTeams = 0;
  let insertedProfiles = 0;
  let unchanged = 0;
  let failed = 0;
  const teamIds: string[] = [];

  try {
    await input.sql.begin(async (tx) => {
      for (const row of input.rows) {
        const slug = row.slug ?? slugify(row.name);
        const canonicalKey = `club:${slug}`;
        let entityId = row.entityId ?? null;

        const existingTeam = await tx<{ id: string; entity_id: string }[]>`
          select id, entity_id from core.teams where slug = ${slug} limit 1
        `;
        if (existingTeam[0]) {
          unchanged += 1;
          teamIds.push(String(existingTeam[0].id));
          const profile = await tx`
            select team_id from core.club_profiles
            where team_id = ${existingTeam[0].id}::uuid limit 1
          `;
          if (!profile[0]) {
            await tx`
              insert into core.club_profiles (team_id, city, venue_stadium_id, website_url)
              values (
                ${existingTeam[0].id}::uuid,
                ${row.city ?? null},
                ${row.venueStadiumId ?? null}::uuid,
                ${row.websiteUrl ?? null}
              )
            `;
            insertedProfiles += 1;
          }
          continue;
        }

        if (!entityId) {
          const reg = await tx<{ id: string }[]>`
            insert into core.entity_registry (
              entity_kind, canonical_key, slug, display_name, status
            ) values (
              'club', ${canonicalKey}, ${slug}, ${row.name}, 'active'
            )
            on conflict (canonical_key) do update
              set display_name = excluded.display_name,
                  updated_at = now()
            returning id
          `;
          // unique on canonical_key — on conflict returning works in PG
          entityId = String(reg[0]!.id);
        } else {
          await tx`
            insert into core.entity_registry (
              id, entity_kind, canonical_key, slug, display_name, status
            ) values (
              ${entityId}::uuid, 'club', ${canonicalKey}, ${slug}, ${row.name}, 'active'
            )
            on conflict (canonical_key) do nothing
          `;
        }

        const team = await tx<{ id: string }[]>`
          insert into core.teams (
            entity_id, team_kind, slug, name, short_name, country_id, status
          ) values (
            ${entityId}::uuid,
            'club',
            ${slug},
            ${row.name},
            ${row.shortName ?? null},
            ${row.countryId ?? null}::uuid,
            'active'
          )
          returning id
        `;
        const teamId = String(team[0]!.id);
        teamIds.push(teamId);
        insertedTeams += 1;

        await tx`
          insert into core.club_profiles (team_id, city, venue_stadium_id, website_url)
          values (
            ${teamId}::uuid,
            ${row.city ?? null},
            ${row.venueStadiumId ?? null}::uuid,
            ${row.websiteUrl ?? null}
          )
          on conflict (team_id) do nothing
        `;
        insertedProfiles += 1;
      }
    });
  } catch {
    failed = input.rows.length;
  }

  return {
    insertedTeams,
    insertedProfiles,
    unchanged,
    failed,
    teamIds,
    elapsedMs: performance.now() - t0,
  };
}
