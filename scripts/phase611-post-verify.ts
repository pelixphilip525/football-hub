/**
 * Post-repair verification + participation coverage (read-only on primary).
 * Reloads URLs from .env to avoid stale wired env from prior scripts.
 */
import { config } from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";

// Force reload from disk so a prior wireDb cannot silently retarget.
const envPath = path.join(process.cwd(), ".env");
const localPath = path.join(process.cwd(), ".env.local");
if (existsSync(localPath)) config({ path: localPath, override: true, quiet: true });
if (existsSync(envPath)) config({ path: envPath, override: true, quiet: true });

import postgres from "postgres";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";

async function main() {
  const direct = process.env.DATABASE_DIRECT_URL!.trim();
  const id = parseEndpointIdentity(direct);
  const sql = postgres(direct, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  try {
    const counts = await sql`
      select
        (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (
          select count(*)::int from core.teams t
          where t.team_kind = 'club' and t.is_archived = false
            and not exists (select 1 from core.club_profiles cp where cp.team_id = t.id)
        ) as missing_profiles,
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null) as scored,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        pg_database_size(current_database())::bigint as bytes
    `;

    const coverage = await sql`
      select
        (select count(*)::int from core.club_profiles where website_url is not null and length(trim(website_url)) > 0) as with_website,
        (select count(*)::int from core.club_profiles where venue_stadium_id is not null) as with_stadium,
        (select count(*)::int from core.club_profiles where city is not null and length(trim(city)) > 0) as with_city,
        (select count(*)::int from core.club_profiles cp
          where cp.venue_stadium_id is not null
            and not exists (select 1 from core.stadiums s where s.id = cp.venue_stadium_id)) as invalid_stadium_fk,
        (select count(*)::int from core.club_profiles cp
          where not exists (select 1 from core.teams t where t.id = cp.team_id)) as orphan_profiles,
        (select count(*)::int from (
           select team_id from core.club_profiles group by team_id having count(*) > 1
         ) d) as duplicate_profiles,
        (select count(*)::int from (
           select slug from core.teams where team_kind = 'club' group by slug having count(*) > 1
         ) d) as duplicate_club_slugs
    `;

    // Stadium links must match provenance venue:{code}:{fdExternalId}
    const stadiumEvidence = await sql`
      select count(*)::int as n
      from core.club_profiles cp
      join core.teams t on t.id = cp.team_id
      join ingestion.external_entity_ids ce
        on ce.canonical_entity_id = t.entity_id
       and ce.entity_kind = 'club'
       and ce.provider_code = 'football_data'
      join ingestion.external_entity_ids se
        on se.provider_code = 'football_data'
       and se.entity_kind = 'stadium'
       and se.external_id like 'venue:%:' || ce.external_id
      join core.stadiums s on s.entity_id = se.canonical_entity_id
      where cp.venue_stadium_id = s.id
    `;

    const mismatchedStadium = await sql`
      select count(*)::int as n
      from core.club_profiles cp
      where cp.venue_stadium_id is not null
        and not exists (
          select 1
          from core.teams t
          join ingestion.external_entity_ids ce
            on ce.canonical_entity_id = t.entity_id
           and ce.entity_kind = 'club'
           and ce.provider_code = 'football_data'
          join ingestion.external_entity_ids se
            on se.provider_code = 'football_data'
           and se.entity_kind = 'stadium'
           and se.external_id like 'venue:%:' || ce.external_id
          join core.stadiums s on s.entity_id = se.canonical_entity_id
          where t.id = cp.team_id and s.id = cp.venue_stadium_id
        )
    `;

    const perSeason = await sql`
      select
        c.slug as competition_slug,
        c.name as competition_name,
        s.label as season_label,
        count(cp.id)::int as participants
      from core.competition_seasons cs
      join core.competitions c on c.id = cs.competition_id
      join core.seasons s on s.id = cs.season_id
      left join core.competition_participants cp on cp.competition_season_id = cs.id
      group by c.slug, c.name, s.label, cs.id
      order by c.name, s.label
    `;

    const saudi = await sql`
      select
        (select count(*)::int from core.competitions where slug = 'saudi-pro-league' or name ilike '%pro league%') as saudi_competitions,
        (
          select count(cp.id)::int
          from core.competition_participants cp
          join core.competition_seasons cs on cs.id = cp.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'saudi-pro-league' or c.name ilike '%saudi%' or c.name ilike '%pro league%'
        ) as saudi_participants,
        (
          select count(*)::int
          from ingestion.external_entity_ids
          where provider_code = 'api_football' and entity_kind = 'club'
        ) as af_club_mappings
    `;

    const matchIdentitySample = await sql`
      select count(*)::int as n, min(id::text) as min_id, max(id::text) as max_id
      from matches.matches
    `;

    const c = counts[0]!;
    const cov = coverage[0]!;
    const ok =
      Number(c.clubs) === 120 &&
      Number(c.profiles) === 120 &&
      Number(c.missing_profiles) === 0 &&
      Number(c.countries) === 12 &&
      Number(c.competitions) === 7 &&
      Number(c.competition_seasons) === 8 &&
      Number(c.participants) === 120 &&
      Number(c.stadiums) === 113 &&
      Number(c.matches) === 380 &&
      Number(c.scored) === 380 &&
      Number(cov.orphan_profiles) === 0 &&
      Number(cov.duplicate_profiles) === 0 &&
      Number(cov.duplicate_club_slugs) === 0 &&
      Number(cov.invalid_stadium_fk) === 0 &&
      Number(mismatchedStadium[0]?.n ?? -1) === 0 &&
      Number(stadiumEvidence[0]?.n ?? 0) === Number(cov.with_stadium);

    console.log(
      JSON.stringify(
        {
          ok,
          target: { host: id.hostFingerprint, database: id.databaseName },
          counts: {
            clubs: Number(c.clubs),
            profiles: Number(c.profiles),
            missingProfiles: Number(c.missing_profiles),
            countries: Number(c.countries),
            competitions: Number(c.competitions),
            competitionSeasons: Number(c.competition_seasons),
            participants: Number(c.participants),
            stadiums: Number(c.stadiums),
            matches: Number(c.matches),
            scored: Number(c.scored),
            externalIds: Number(c.external_ids),
            databaseBytes: Number(c.bytes),
          },
          profileCoverage: {
            withWebsite: Number(cov.with_website),
            withStadium: Number(cov.with_stadium),
            withCity: Number(cov.with_city),
            stadiumEvidenceMatched: Number(stadiumEvidence[0]?.n ?? 0),
            mismatchedStadiumLinks: Number(mismatchedStadium[0]?.n ?? 0),
            orphanProfiles: Number(cov.orphan_profiles),
            duplicateProfiles: Number(cov.duplicate_profiles),
            duplicateClubSlugs: Number(cov.duplicate_club_slugs),
            invalidStadiumFk: Number(cov.invalid_stadium_fk),
          },
          perSeasonParticipation: perSeason,
          saudiCoverage: saudi[0],
          matchIdentitySample: matchIdentitySample[0],
        },
        null,
        2,
      ),
    );
    process.exit(ok ? 0 : 1);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
