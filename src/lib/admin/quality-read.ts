import { neon } from "@neondatabase/serverless";
import { getPooledDatabaseUrl } from "@/lib/db/urls";
import { publicConflictValue } from "@/lib/admin/quality";

const TTL = 60_000;
let cache: { at: number; value: QualityReport } | null = null;

export type QualityIssue = { id: string; severity: "suspected" | "confirmed"; count: number; detail: string };

export type QualityReport = { issues: QualityIssue[]; conflicts: ConflictRow[] };

export type ConflictRow = {
  id: string;
  entityKind: string;
  status: string;
  fieldName: string | null;
  leftProvider: string | null;
  rightProvider: string | null;
  leftValue: string;
  rightValue: string;
};

export async function loadQuality(): Promise<QualityReport> {
  if (cache && Date.now() - cache.at < TTL) return cache.value;
  const sql = neon(getPooledDatabaseUrl());
  const counts = await sql`
    select
      (select count(*)::int from (
        select lower(name), country_id from core.teams
        where team_kind = 'club' and is_archived = false and country_id is not null
        group by lower(name), country_id having count(*) > 1
      ) clubs) as duplicate_clubs,
      (select count(*)::int from (
        select lower(display_name), date_of_birth from core.players
        where is_archived = false and date_of_birth is not null
        group by lower(display_name), date_of_birth having count(*) > 1
      ) players) as duplicate_players,
      (select count(*)::int from (
        select lower(display_name), date_of_birth from core.coaches
        where is_archived = false and date_of_birth is not null
        group by lower(display_name), date_of_birth having count(*) > 1
      ) coaches) as duplicate_coaches,
      (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
      (select count(*)::int from (
        select competition_id, season_id from core.competition_seasons
        group by competition_id, season_id having count(*) > 1
      ) seasons) as duplicate_seasons,
      (select count(*)::int from matches.matches m
        left join matches.match_scores s on s.match_id = m.id
        where m.status = 'finished' and (s.match_id is null or s.home_score_ft is null or s.away_score_ft is null)
      ) as missing_scores,
      (select count(*)::int from matches.matches
        where kickoff_precision = 'exact' and kickoff_at is not null and kickoff_at::time = time '00:00:00'
      ) as midnight_kickoffs,
      (select count(*)::int from core.coach_appointments a
        join core.coach_appointments b on a.coach_id = b.coach_id and a.id < b.id
        where a.start_date <= coalesce(b.end_date, date '9999-12-31')
          and b.start_date <= coalesce(a.end_date, date '9999-12-31')
      ) as overlapping_appointments,
      (select count(*)::int from core.player_season_memberships where end_date is null) as open_memberships,
      (select count(*)::int from (
        select lower(name), country_id from core.stadiums
        where is_archived = false and country_id is not null
        group by lower(name), country_id having count(*) > 1
      ) stadiums) as duplicate_stadiums,
      (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false and country_id is null) as nations_without_country,
      (select count(*)::int from (
        select 1 from ingestion.source_provenance
        where content_hash is not null
        group by record_kind, record_id, provider_code, content_hash
        having count(*) > 1
        limit 20
      ) provenance) as duplicate_provenance,
      (select count(*)::int from core.media_assets where attribution is null or btrim(attribution) = '' or license is null or btrim(license) = '') as missing_attribution,
      (select count(*)::int from core.entity_media em left join core.entity_registry er on er.id = em.entity_id where er.id is null) as invalid_media_refs
  ` as Record<string, unknown>[];
  const row = counts[0] ?? {};
  const n = (key: string) => Number(row[key] ?? 0);
  const conflicts = await sql`
    select id::text as id, entity_kind, status, field_name, left_provider, right_provider, left_value, right_value
    from ingestion.data_conflicts
    order by created_at desc
    limit 50
  ` as { id: string; entity_kind: string; status: string; field_name: string | null; left_provider: string | null; right_provider: string | null; left_value: unknown; right_value: unknown }[];
  const issues: QualityIssue[] = [
    { id: "duplicate-clubs", severity: "suspected", count: n("duplicate_clubs"), detail: "Same club name and country. Not a confirmed merge." },
    { id: "duplicate-players", severity: "suspected", count: n("duplicate_players"), detail: "Same player display name and date of birth. Name-only matches are excluded." },
    { id: "duplicate-coaches", severity: "suspected", count: n("duplicate_coaches"), detail: "Same coach display name and date of birth. Name-only matches are excluded." },
    { id: "provider-conflicts", severity: "confirmed", count: n("open_conflicts"), detail: "Open rows in ingestion.data_conflicts." },
    { id: "duplicate-seasons", severity: "confirmed", count: n("duplicate_seasons"), detail: "Repeated competition and season pairs. The unique index should keep this at zero." },
    { id: "missing-scores", severity: "confirmed", count: n("missing_scores"), detail: "Finished matches without both regulation scores." },
    { id: "midnight-kickoffs", severity: "suspected", count: n("midnight_kickoffs"), detail: "Exact precision at midnight may be a date-only kickoff. It is not marked incorrect." },
    { id: "overlapping-appointments", severity: "suspected", count: n("overlapping_appointments"), detail: "Coach appointment dates overlap. Open appointments are not confirmed managers." },
    { id: "open-memberships", severity: "suspected", count: n("open_memberships"), detail: "Memberships without an end date are not confirmed current clubs." },
    { id: "duplicate-stadiums", severity: "suspected", count: n("duplicate_stadiums"), detail: "Same stadium name and country. Not a confirmed merge." },
    { id: "nations-without-country", severity: "confirmed", count: n("nations_without_country"), detail: "National teams with no country reference." },
    { id: "duplicate-provenance", severity: "suspected", count: n("duplicate_provenance"), detail: n("duplicate_provenance") >= 20 ? "At least 20 repeated provenance groups. The scan stops at 20 and is not a full total." : "Repeated provenance groups with the same content hash." },
    { id: "missing-attribution", severity: "confirmed", count: n("missing_attribution"), detail: "Media assets missing attribution or a license." },
    { id: "invalid-media-refs", severity: "confirmed", count: n("invalid_media_refs"), detail: "Entity media rows whose entity is missing. Foreign keys should keep this at zero." },
  ];
  const value = {
    issues,
    conflicts: conflicts.map((item) => ({
      id: item.id,
      entityKind: item.entity_kind,
      status: item.status,
      fieldName: item.field_name,
      leftProvider: item.left_provider,
      rightProvider: item.right_provider,
      leftValue: publicConflictValue(item.left_value),
      rightValue: publicConflictValue(item.right_value),
    })),
  };
  cache = { at: Date.now(), value };
  return value;
}

export async function loadConflict(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select id::text as id, entity_kind, canonical_entity_id::text as canonical_entity_id, status, field_name,
      left_provider, right_provider, left_value, right_value, resolution
    from ingestion.data_conflicts where id = ${id}::uuid limit 1
  ` as { id: string; entity_kind: string; canonical_entity_id: string | null; status: string; field_name: string | null; left_provider: string | null; right_provider: string | null; left_value: unknown; right_value: unknown; resolution: string | null }[];
  const row = rows[0];
  if (!row) return null;
  return { ...row, leftValue: publicConflictValue(row.left_value), rightValue: publicConflictValue(row.right_value) };
}
