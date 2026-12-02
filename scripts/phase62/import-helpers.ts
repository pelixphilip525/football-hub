import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import type postgres from "postgres";
import { slugify } from "../../src/lib/ingestion/persistence/production-writers";

export type Counters = {
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  deferred: number;
  conflicts: number;
  ingestionRecords: number;
};

export function emptyCounters(): Counters {
  return {
    inserted: 0,
    updated: 0,
    unchanged: 0,
    rejected: 0,
    deferred: 0,
    conflicts: 0,
    ingestionRecords: 0,
  };
}

export function addAction(c: Counters, action: string) {
  c.ingestionRecords += 1;
  if (action === "insert") c.inserted += 1;
  else if (action === "update") c.updated += 1;
  else if (action === "unchanged") c.unchanged += 1;
  else if (action === "reject") c.rejected += 1;
  else if (action === "defer") c.deferred += 1;
}

export function mergeCounters(a: Counters, b: Counters): Counters {
  return {
    inserted: a.inserted + b.inserted,
    updated: a.updated + b.updated,
    unchanged: a.unchanged + b.unchanged,
    rejected: a.rejected + b.rejected,
    deferred: a.deferred + b.deferred,
    conflicts: a.conflicts + b.conflicts,
    ingestionRecords: a.ingestionRecords + b.ingestionRecords,
  };
}

export async function dbSnapshot(sql: postgres.Sql) {
  const size = await sql`select pg_database_size(current_database())::bigint as bytes`;
  const mig = await sql`select hash from drizzle.__drizzle_migrations order by created_at`;
  const counts = await sql`
    select
      (select count(*)::int from core.countries) as countries,
      (select count(*)::int from core.regions) as regions,
      (select count(*)::int from core.competitions) as competitions,
      (select count(*)::int from core.competition_seasons) as competition_seasons,
      (select count(*)::int from core.teams where team_kind = 'club') as club_identities,
      (select count(*)::int from core.club_profiles) as club_profiles,
      (select count(*)::int from core.teams t
        where t.team_kind = 'club'
          and not exists (select 1 from core.club_profiles p where p.team_id = t.id)
      ) as missing_club_profiles,
      (select count(*)::int from core.stadiums) as stadiums,
      (select count(*)::int from core.competition_participants) as participants,
      (select count(*)::int from matches.matches) as matches,
      (select count(*)::int from matches.match_scores
        where home_score_ft is not null and away_score_ft is not null) as full_time_scores,
      (select count(*)::int from ingestion.external_entity_ids) as external_ids,
      (select count(*)::int from ingestion.source_provenance) as provenance,
      (select count(*)::int from ingestion.data_conflicts) as conflicts,
      (select count(*)::int from (
         select team_id from core.club_profiles group by team_id having count(*) > 1
       ) d) as duplicate_club_profiles,
      (select count(*)::int from core.club_profiles p
        where not exists (select 1 from core.teams t where t.id = p.team_id)) as orphan_club_profiles,
      (select count(*)::int from core.club_profiles p
        where p.venue_stadium_id is not null
          and not exists (select 1 from core.stadiums s where s.id = p.venue_stadium_id)
      ) as invalid_stadium_fks
  `;
  return {
    databaseBytes: Number(size[0]?.bytes ?? 0),
    migrationHashes: mig.map((m) => String(m.hash)),
    counts: Object.fromEntries(
      Object.entries(counts[0] ?? {}).map(([k, v]) => [k, Number(v)]),
    ) as Record<string, number>,
  };
}

export function seasonLabelFromFd(comp: Record<string, unknown>): {
  label: string;
  startYear: number;
  endYear: number;
  startDate: string | null;
  endDate: string | null;
} | null {
  const cur = comp.currentSeason as Record<string, unknown> | undefined;
  if (!cur) return null;
  const start = String(cur.startDate ?? "").slice(0, 10);
  const end = String(cur.endDate ?? "").slice(0, 10);
  if (!/^\d{4}/.test(start)) return null;
  const startYear = Number(start.slice(0, 4));
  const endYear = end ? Number(end.slice(0, 4)) : startYear;
  const label =
    startYear === endYear ? String(startYear) : `${startYear}/${String(endYear).slice(-2)}`;
  return { label, startYear, endYear, startDate: start || null, endDate: end || null };
}

export function normalizeClubName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function nameMatchesHint(clubName: string, hint: string): boolean {
  const a = normalizeClubName(clubName);
  const b = normalizeClubName(hint);
  return a.includes(b) || b.includes(a);
}

export { slugify };

export type PayloadCache = {
  get: (key: string) => unknown | undefined;
  remember: (key: string, data: unknown) => Promise<string>;
  dir: string;
};

export async function createPayloadCache(phaseDir: string): Promise<PayloadCache> {
  const dir = join(process.cwd(), ".tmp", phaseDir);
  await mkdir(dir, { recursive: true });
  const mem = new Map<string, unknown>();

  return {
    dir,
    get(key) {
      return mem.get(key);
    },
    async remember(key, data) {
      mem.set(key, data);
      const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
      await writeFile(
        join(dir, `${key.replace(/[^\w.-]+/g, "_")}.json`),
        JSON.stringify({ sha256: hash, fetchedAt: new Date().toISOString(), data }),
      );
      return hash;
    },
  };
}

export async function loadJsonFile<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export async function coverageByCompetition(sql: postgres.Sql) {
  const rows = await sql`
    select
      c.slug as competition_slug,
      c.short_name as competition_code,
      c.name as competition_name,
      s.label as season_label,
      count(distinct cp.team_id)::int as participant_clubs,
      count(distinct case when t.team_kind = 'club' then t.id end)::int as club_rows
    from core.competition_seasons cs
    join core.competitions c on c.id = cs.competition_id
    join core.seasons s on s.id = cs.season_id
    left join core.competition_participants cp on cp.competition_season_id = cs.id
    left join core.teams t on t.id = cp.team_id
    group by c.slug, c.short_name, c.name, s.label
    order by c.slug, s.label
  `;
  return rows.map((r) => ({
    competitionSlug: String(r.competition_slug),
    competitionCode: r.competition_code != null ? String(r.competition_code) : null,
    competitionName: String(r.competition_name),
    seasonLabel: String(r.season_label),
    participantClubs: Number(r.participant_clubs),
    clubRows: Number(r.club_rows),
  }));
}

export async function websiteStadiumCityCoverage(sql: postgres.Sql) {
  const rows = await sql`
    select
      count(*)::int as clubs,
      count(*) filter (where p.website_url is not null)::int as with_website,
      count(*) filter (where p.venue_stadium_id is not null)::int as with_stadium,
      count(*) filter (where p.city is not null)::int as with_city
    from core.teams t
    join core.club_profiles p on p.team_id = t.id
    where t.team_kind = 'club'
  `;
  return {
    clubs: Number(rows[0]?.clubs ?? 0),
    withWebsite: Number(rows[0]?.with_website ?? 0),
    withStadium: Number(rows[0]?.with_stadium ?? 0),
    withCity: Number(rows[0]?.with_city ?? 0),
  };
}
