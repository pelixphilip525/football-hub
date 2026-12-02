/**
 * Phase 6.3C.1 — read-only production integrity audit + correction plans.
 * No live football API requests. No production football writes.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { createSqlStore, syncCredentialsFromEnv } from "../src/lib/api-management";
import { getProvider } from "../src/lib/api-management/provider-registry";
import { buildCompetitionIdentity } from "../src/lib/ingestion/competition-identity";

const EXPECTED = {
  countries: 14,
  regions: 2,
  competitions: 14,
  active_competitions: 13,
  competition_seasons: 15,
  clubs: 237,
  profiles: 237,
  missing_profiles: 0,
  stadiums: 224,
  participants: 253,
  matches: 380,
  scored: 380,
  players: 228,
  coaches: 13,
  player_positions: 228,
  player_memberships: 228,
  coach_appointments: 13,
  player_nationalities: 0,
  coach_nationalities: 11,
  external_ids: 1372,
  provenance: 1388,
  conflicts: 2,
  databaseBytes: 16_261_120,
} as const;

async function snapshot(sql: import("postgres").Sql) {
  const size = await sql`select pg_database_size(current_database())::bigint as bytes`;
  const rows = await sql`
    select
      (select count(*)::int from core.countries) as countries,
      (select count(*)::int from core.regions) as regions,
      (select count(*)::int from core.competitions) as competitions,
      (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
      (select count(*)::int from core.competition_seasons) as competition_seasons,
      (select count(*)::int from core.teams where team_kind = 'club') as clubs,
      (select count(*)::int from core.club_profiles) as profiles,
      (select count(*)::int from core.teams t
        where t.team_kind = 'club'
          and not exists (select 1 from core.club_profiles p where p.team_id = t.id)) as missing_profiles,
      (select count(*)::int from core.stadiums) as stadiums,
      (select count(*)::int from core.competition_participants) as participants,
      (select count(*)::int from matches.matches) as matches,
      (select count(*)::int from matches.match_scores
        where home_score_ft is not null and away_score_ft is not null) as scored,
      (select count(*)::int from core.players) as players,
      (select count(*)::int from core.coaches) as coaches,
      (select count(*)::int from core.player_positions) as player_positions,
      (select count(*)::int from core.player_season_memberships) as player_memberships,
      (select count(*)::int from core.coach_appointments) as coach_appointments,
      (select count(*)::int from core.player_nationalities) as player_nationalities,
      (select count(*)::int from core.coach_nationalities) as coach_nationalities,
      (select count(*)::int from ingestion.external_entity_ids) as external_ids,
      (select count(*)::int from ingestion.source_provenance) as provenance,
      (select count(*)::int from ingestion.data_conflicts where status = 'open') as conflicts
  `;
  return {
    databaseBytes: Number(size[0]?.bytes ?? 0),
    counts: Object.fromEntries(
      Object.entries(rows[0] ?? {}).map(([k, v]) => [k, Number(v)]),
    ) as Record<string, number>,
  };
}

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  const evidence: Record<string, unknown> = {
    phase: "6.3c.1",
    completedAt: new Date().toISOString(),
    authorizations: {
      liveApi: false,
      productionFootballWrites: false,
      productionIdentityMerges: false,
      productionMappingChanges: false,
      migrations: false,
    },
  };

  try {
    // --- Baseline ---
    const before = await snapshot(primary.sql);
    const mismatches: string[] = [];
    for (const [k, expected] of Object.entries(EXPECTED)) {
      if (k === "databaseBytes") {
        if (before.databaseBytes !== expected) {
          mismatches.push(
            `databaseBytes: expected ${expected} got ${before.databaseBytes}`,
          );
        }
        continue;
      }
      const actual = before.counts[k];
      if (actual !== expected) mismatches.push(`${k}: expected ${expected} got ${actual}`);
    }
    evidence.baseline = {
      ok: mismatches.length === 0,
      mismatches,
      counts: before.counts,
      databaseBytes: before.databaseBytes,
      primary: {
        host: primary.identity.hostFingerprint,
        database: primary.identity.databaseName,
      },
      test: {
        host: test.identity.hostFingerprint,
        database: test.identity.databaseName,
      },
    };

    // --- German Bundesliga ---
    const bundesligen = await primary.sql`
      select c.id::text, c.entity_id::text, c.slug, c.name, c.short_name,
             c.competition_type, c.gender, c.country_id::text, c.is_archived,
             co.iso2 as country_iso2, co.name as country_name,
             er.canonical_key, er.slug as registry_slug, er.display_name
      from core.competitions c
      left join core.countries co on co.id = c.country_id
      left join core.entity_registry er on er.id = c.entity_id
      where c.slug in ('bundesliga', 'austrian-bundesliga')
         or c.name ilike '%bundesliga%'
      order by c.slug
    `;
    const deCountry = await primary.sql`
      select id::text, iso2, name from core.countries where iso2 = 'DE' limit 1
    `;
    const atCountry = await primary.sql`
      select id::text, iso2, name from core.countries where iso2 = 'AT' limit 1
    `;
    const bl1 = bundesligen.find((r) => String(r.slug) === "bundesliga");
    const atBl = bundesligen.find((r) => String(r.slug) === "austrian-bundesliga");
    const blMappings = bl1
      ? await primary.sql`
          select provider_code, external_id, entity_kind
          from ingestion.external_entity_ids
          where canonical_entity_id = ${String(bl1.entity_id)}::uuid
        `
      : [];
    const blSeasons = bl1
      ? await primary.sql`
          select cs.id::text, cs.name, s.label as season_label,
                 cs.start_date, cs.end_date, cs.is_current,
                 (select count(*)::int from core.competition_participants cp
                  where cp.competition_season_id = cs.id) as participants
          from core.competition_seasons cs
          left join core.seasons s on s.id = cs.season_id
          where cs.competition_id = ${String(bl1.id)}::uuid
          order by cs.start_date
        `
      : [];
    const blProvenance = bl1
      ? await primary.sql`
          select provider_code, record_kind, left(content_hash, 16) as hash_prefix
          from ingestion.source_provenance
          where canonical_entity_id = ${String(bl1.entity_id)}::uuid
          limit 10
        `
      : [];
    const correctIdentity = buildCompetitionIdentity({
      name: "Bundesliga",
      competitionType: "league",
      countryIso2: "DE",
      associationCode: "DFB",
      gender: "male",
      shortName: "BL1",
      presentationSlug: "bundesliga",
    });
    const austrianIdentity = buildCompetitionIdentity({
      name: "Austrian Bundesliga",
      competitionType: "league",
      countryIso2: "AT",
      associationCode: "OEFB",
      gender: "male",
      presentationSlug: "austrian-bundesliga",
    });

    const bundesligaPlan: Record<string, unknown> = {
      issue: "German Bundesliga presentation slug bundesliga references Austria",
      german: bl1 ?? null,
      austrian: atBl ?? null,
      germanCountry: deCountry[0] ?? null,
      austrianCountry: atCountry[0] ?? null,
      germanMappings: blMappings,
      germanSeasons: blSeasons,
      germanProvenance: blProvenance,
      correctCanonicalKey: correctIdentity.canonicalKey,
      austrianCanonicalKey: austrianIdentity.canonicalKey,
      currentRegistryKey: bl1 ? String(bl1.canonical_key) : null,
      fieldsLikelyIncorrect: bl1
        ? {
            country_id: {
              before: String(bl1.country_id),
              after: deCountry[0] ? String(deCountry[0].id) : null,
              reason: "iso2 AT → should be DE",
            },
            entity_registry_canonical_key: {
              before: String(bl1.canonical_key),
              after: correctIdentity.canonicalKey,
              reason: "registry key should be geography-qualified for DE",
              applyIfDifferent: String(bl1.canonical_key) !== correctIdentity.canonicalKey,
            },
          }
        : null,
      preserve: {
        competitionUuid: bl1 ? String(bl1.id) : null,
        austrianCompetitionUuid: atBl ? String(atBl.id) : null,
        seasonUuids: blSeasons.map((s) => String(s.id)),
        presentationSlug: "bundesliga",
        providerMappings: true,
        participants: true,
      },
      transactionPlan: [
        "BEGIN",
        "UPDATE core.competitions SET country_id = :deCountryId, updated_at = now() WHERE id = :bundesligaId AND country_id = :atCountryId",
        "UPDATE core.entity_registry SET canonical_key = :correctKey, updated_at = now() WHERE id = :entityId AND canonical_key = :oldKey (only if old key is AT-qualified or unqualified collision form)",
        "VERIFY season/participant/mapping counts unchanged",
        "COMMIT or ROLLBACK",
      ],
      rollbackPlan:
        "UPDATE competitions.country_id and entity_registry.canonical_key back to before values within same transaction or compensating TX",
      status: "dry_run_only_not_applied_to_primary",
      requiredApproval:
        "OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_TOKEN=OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_OK",
    };

    // TEST rehearsal (synthetic / local TEST only — may not have same UUIDs)
    let testRehearsal: Record<string, unknown> = { skipped: true };
    try {
      const testBl = await test.sql`
        select c.id::text, c.country_id::text, co.iso2
        from core.competitions c
        left join core.countries co on co.id = c.country_id
        where c.slug = 'bundesliga'
        limit 1
      `;
      const testDe = await test.sql`
        select id::text from core.countries where iso2 = 'DE' limit 1
      `;
      if (testBl[0] && testDe[0] && String(testBl[0].iso2) === "AT") {
        await test.sql.begin(async (tx) => {
          const beforeCountry = String(testBl[0]!.country_id);
          await tx`
            update core.competitions
            set country_id = ${String(testDe[0]!.id)}::uuid, updated_at = now()
            where id = ${String(testBl[0]!.id)}::uuid
          `;
          const after = await tx`
            select co.iso2 from core.competitions c
            join core.countries co on co.id = c.country_id
            where c.id = ${String(testBl[0]!.id)}::uuid
          `;
          // roll back rehearsal
          await tx`
            update core.competitions
            set country_id = ${beforeCountry}::uuid, updated_at = now()
            where id = ${String(testBl[0]!.id)}::uuid
          `;
          testRehearsal = {
            ok: String(after[0]?.iso2) === "DE",
            rolledBack: true,
            note: "TEST-only country_id flip+rollback; UUIDs distinct from production",
          };
        });
      } else {
        testRehearsal = {
          skipped: true,
          reason: testBl[0]
            ? `TEST bundesliga country is ${testBl[0].iso2}`
            : "TEST lacks bundesliga competition",
        };
      }
    } catch (e) {
      testRehearsal = {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }
    bundesligaPlan.testRehearsal = testRehearsal;
    evidence.bundesligaCorrection = bundesligaPlan;

    // --- AF 307 Saudi ---
    const conflict307 = await primary.sql`
      select id::text, entity_kind, field_name, status, left_provider, right_provider,
             left_value, right_value, created_at
      from ingestion.data_conflicts
      where status = 'open'
        and (left_value::text like '%307%' or right_value::text like '%307%')
      limit 1
    `;
    const saudiComps = await primary.sql`
      select c.id::text, c.entity_id::text, c.slug, c.name, c.is_archived,
             co.iso2, er.canonical_key
      from core.competitions c
      left join core.countries co on co.id = c.country_id
      left join core.entity_registry er on er.id = c.entity_id
      where c.slug in ('pro-league', 'saudi-pro-league')
         or c.name ilike '%saudi%pro%'
         or c.name ilike '%pro league%'
      order by c.is_archived, c.slug
    `;
    const af307Maps = await primary.sql`
      select e.external_id, e.canonical_entity_id::text, e.entity_kind,
             c.slug, c.name, c.is_archived
      from ingestion.external_entity_ids e
      left join core.competitions c on c.entity_id = e.canonical_entity_id
      where e.provider_code = 'api_football'
        and e.external_id = '307'
    `;
    const saudiSeasons = await primary.sql`
      select c.slug, c.is_archived, cs.id::text, cs.name, s.label as season_label,
             cs.start_date, cs.end_date, cs.is_current,
             (select count(*)::int from core.competition_participants cp
              where cp.competition_season_id = cs.id) as participants
      from core.competitions c
      join core.competition_seasons cs on cs.competition_id = c.id
      left join core.seasons s on s.id = cs.season_id
      where c.slug in ('pro-league', 'saudi-pro-league')
      order by c.slug, cs.start_date
    `;
    evidence.saudiConflict307 = {
      conflict: conflict307[0] ?? null,
      competitions: saudiComps,
      af307Mappings: af307Maps,
      seasons: saudiSeasons,
      finding:
        af307Maps.length > 1
          ? "Dual AF external_id 307 mappings to distinct canonical competitions — mapping conflict, not proven same-season merge"
          : "Inspect mapping count",
      recommendation:
        "Keep archived saudi-pro-league rows; after owner review remapa single surviving mapping for 307 to active pro-league; do not delete; do not attach 2026 observation squads to 2024 seasons",
      requiredApproval:
        "OWNER_PHASE63C1_SAUDI307_CORRECTION_TOKEN=OWNER_PHASE63C1_SAUDI307_CORRECTION_OK",
      liveVerificationPlanIfNeeded: {
        requests: 1,
        operation: "AF /leagues?id=307",
        purpose: "Confirm provider current league identity label/country/season",
        approval: "OWNER_PHASE63C2_API_OK (future)",
      },
      status: "open_not_auto_resolved",
    };

    // --- AF 1374 stadium ---
    const conflict1374 = await primary.sql`
      select id::text, entity_kind, field_name, status, left_value, right_value
      from ingestion.data_conflicts
      where status = 'open'
        and (left_value::text like '%1374%' or right_value::text like '%1374%')
      limit 1
    `;
    const stadiumMaps = await primary.sql`
      select e.external_id, e.canonical_entity_id::text,
             s.id::text as stadium_id, s.slug, s.name, s.city, s.capacity,
             s.latitude, s.longitude, co.iso2
      from ingestion.external_entity_ids e
      join core.stadiums s on s.entity_id = e.canonical_entity_id
      left join core.countries co on co.id = s.country_id
      where e.provider_code = 'api_football' and e.external_id = '1374'
    `;
    const stadiumIds = stadiumMaps.map((r) => String(r.stadium_id));
    const venueLinks =
      stadiumIds.length > 0
        ? await primary.sql`
            select ts.stadium_id::text, ts.team_id::text, t.name as club_name, t.slug
            from core.team_stadiums ts
            join core.teams t on t.id = ts.team_id
            where ts.stadium_id = any(${stadiumIds}::uuid[])
          `
        : [];
    evidence.stadiumConflict1374 = {
      conflict: conflict1374[0] ?? null,
      stadiums: stadiumMaps,
      venueRelationships: venueLinks,
      finding:
        stadiumMaps.length === 2
          ? "Two distinct stadium canonicals share AF external id 1374 — treat as mapping conflict until provenance/city/coords prove same physical venue"
          : "Unexpected mapping count",
      recommendation:
        "Do not merge by name. Compare coords/city/capacity/provenance; if same venue, remap external id to surviving stadium and soft-archive unused duplicate only if zero venue links; else keep open",
      requiredApproval:
        "OWNER_PHASE63C1_STADIUM1374_CORRECTION_TOKEN=OWNER_PHASE63C1_STADIUM1374_CORRECTION_OK",
      status: "open_insufficient_auto_evidence",
    };

    // --- Al Nassr quarantine ---
    const alNassr = await primary.sql`
      select t.id::text, t.entity_id::text, t.name, t.slug, co.iso2
      from core.teams t
      left join core.countries co on co.id = t.country_id
      where t.slug = 'al-nassr'
      limit 1
    `;
    const alMaps = alNassr[0]
      ? await primary.sql`
          select provider_code, external_id, entity_kind
          from ingestion.external_entity_ids
          where canonical_entity_id = ${String(alNassr[0].entity_id)}::uuid
        `
      : [];
    const alPlayers = await primary.sql`
      select count(*)::int as n from core.player_season_memberships m
      join core.teams t on t.id = m.team_id where t.slug = 'al-nassr'
    `;
    evidence.alNassrQuarantine = {
      club: alNassr[0] ?? null,
      mappings: alMaps,
      existingMemberships: Number(alPlayers[0]?.n ?? 0),
      whyQuarantined:
        "Phase 6.3B quarantined because open AF competition conflict 307 involves Saudi Pro League identity",
      dependencyAnalysis: {
        clubIdentityResolution: "Independent — canonical club UUID + AF team 2939 mapping exist",
        playerIdentityCollection: "Independent of competition mapping (squad endpoint is team-scoped)",
        observationMembershipWithoutSeason:
          "Schema supports competition_season_id NULL with observation start_date — does NOT require resolving 307",
        coachCollection: "Independent (AF /coachs?team=)",
        coachAppointment: "Independent of competition conflict if team_id + startDate known",
        competitionSeasonAttachment: "BLOCKED until 307 resolved if season-scoped membership required",
      },
      quarantineStillRequiredFor:
        "Any import that would write competition_season_id for Saudi 2024/2026 seasons or remap competition 307",
      smallestSafeImportPlan: {
        liveRequests: 2,
        operations: ["AF /players/squads?team=2939", "AF /coachs?team=2939"],
        persist: "players + coaches + observation-dated memberships (null season) + appointments with startDate",
        avoid: "competition_season links; competition identity writes; conflict auto-resolve",
        approval: "OWNER_PHASE63C2_API_OK + OWNER_PHASE63C2_IMPORT_OK",
      },
      removeQuarantineNow: false,
      reason:
        "Safe observation import is possible in principle, but still requires new live API + import owner approval (not granted in 6.3C.1)",
    };

    // --- FD quota audit ---
    const store = createSqlStore(primary.sql);
    await syncCredentialsFromEnv(store, process.env);
    const fdProvider = getProvider("football_data");
    const groups = await primary.sql`
      select id::text, provider_code, name, daily_limit, minute_limit, shared_allowance, reset_timezone
      from system.api_quota_groups
      where provider_code in ('football_data', 'api_football')
      order by provider_code
    `;
    const usage = await primary.sql`
      select g.provider_code, g.name, u.usage_date, u.reserved_count, u.confirmed_count
      from system.api_usage_daily u
      join system.api_quota_groups g on g.id = u.quota_group_id
      where g.provider_code in ('football_data', 'api_football')
      order by u.usage_date desc, g.provider_code
      limit 20
    `;
    const creds = await primary.sql`
      select provider_code, count(*)::int as n, count(*) filter (where is_enabled)::int as enabled
      from system.api_credential_refs
      where provider_code in ('football_data', 'api_football')
      group by provider_code
    `;
    evidence.footballDataQuotaAudit = {
      rootCause:
        "INTERNAL application defaultDailyLimit=10 on football_data shared-default quota group — not a verified provider daily cap. Project docs state FD free tier ~10 requests/MINUTE; API_MANAGEMENT.md already labels 10/day as conservative/unverified planning default.",
      providerDocumentedLimit: {
        source: "docs/DATA_PROVIDERS.md",
        observed: "10/min, delayed scores; free ~12 competitions",
        dailyOfficialClaimInRepo: null,
      },
      codeDefault: {
        defaultDailyLimit: fdProvider?.defaultDailyLimit ?? null,
        defaultMinuteLimit: fdProvider?.defaultMinuteLimit ?? null,
        resetTimezone: fdProvider?.resetTimezone ?? null,
      },
      sqlStoreGroups: groups,
      recentUsage: usage,
      credentials: creds,
      minuteVsDay:
        "Minute and day counters are separate tables (rate_limit_windows vs api_usage_daily). Exhaustion at 10/10 was daily reserved_count hitting daily_limit=10, not minute window conversion.",
      sharedKeys:
        "Multiple FD credential refs share one quota group — additional keys do not multiply daily allowance",
      proposedCorrection: {
        action:
          "Under owner approval, raise football_data shared-default daily_limit to a documented planning value (e.g. null daily + keep minute_limit=10, or 100/day if owner accepts unverified free-tier headroom) WITHOUT resetting counters and WITHOUT rotating keys",
        doNot: [
          "reset api_usage_daily counters to bypass",
          "assume 1 key = 1 independent quota",
          "treat 10/min as 10/day",
        ],
        requiredApproval:
          "OWNER_PHASE63C1_QUOTA_CONFIG_TOKEN=OWNER_PHASE63C1_QUOTA_CONFIG_OK",
      },
      status: "proposal_only_not_applied",
    };

    // --- Player/coach metadata completeness ---
    const playerMeta = await primary.sql`
      select
        count(*)::int as total,
        count(*) filter (where full_name is not null and full_name <> '')::int as has_full_name,
        count(*) filter (where display_name is not null and display_name <> '')::int as has_display_name,
        count(*) filter (where date_of_birth is not null)::int as has_dob,
        count(*) filter (where place_of_birth is not null)::int as has_birthplace,
        count(*) filter (where height_cm is not null)::int as has_height,
        count(*) filter (where weight_kg is not null)::int as has_weight,
        count(*) filter (where preferred_foot is not null)::int as has_preferred_foot
      from core.players
    `;
    const playerNat = await primary.sql`
      select count(distinct player_id)::int as players_with_nationality
      from core.player_nationalities
    `;
    const playerPos = await primary.sql`
      select count(distinct player_id)::int as players_with_position
      from core.player_positions
    `;
    const playerMaps = await primary.sql`
      select count(distinct canonical_entity_id)::int as players_with_external_id
      from ingestion.external_entity_ids where entity_kind = 'player'
    `;
    const membershipMeta = await primary.sql`
      select
        count(*)::int as total,
        count(*) filter (where competition_season_id is null)::int as observation_only,
        count(*) filter (where competition_season_id is not null)::int as with_season,
        count(*) filter (where shirt_number is not null)::int as with_shirt,
        count(distinct start_date)::int as distinct_start_dates,
        min(start_date)::text as min_start,
        max(start_date)::text as max_start
      from core.player_season_memberships
    `;
    const mediaPlayers = await primary.sql`
      select count(*)::int as n
      from core.entity_media em
      join core.players p on p.entity_id = em.entity_id
    `;
    const coachMeta = await primary.sql`
      select
        count(*)::int as total,
        count(*) filter (where date_of_birth is not null)::int as has_dob
      from core.coaches
    `;
    const appointments = await primary.sql`
      select t.slug as club_slug, a.role, a.start_date::text, a.end_date::text,
             c.display_name, c.slug as coach_slug
      from core.coach_appointments a
      join core.coaches c on c.id = a.coach_id
      join core.teams t on t.id = a.team_id
      order by t.slug, a.start_date nulls last, c.display_name
    `;
    const openAppointments = appointments.filter((a) => !a.end_date);
    const multiCoachClubs = await primary.sql`
      select t.slug, count(*)::int as appointment_count,
             count(*) filter (where a.end_date is null)::int as open_count
      from core.coach_appointments a
      join core.teams t on t.id = a.team_id
      group by t.slug
      having count(*) > 1
      order by t.slug
    `;
    evidence.playerMetadataAudit = {
      players: playerMeta[0],
      playersWithNationality: Number(playerNat[0]?.players_with_nationality ?? 0),
      playersWithPosition: Number(playerPos[0]?.players_with_position ?? 0),
      playersWithExternalId: Number(playerMaps[0]?.players_with_external_id ?? 0),
      memberships: membershipMeta[0],
      mediaLinks: Number(mediaPlayers[0]?.n ?? 0),
      note: "AF squads provided name/position/shirt; DOB/nationality/height/weight/foot absent — left null",
    };
    evidence.coachMetadataAudit = {
      coaches: coachMeta[0],
      appointments,
      openAppointments: openAppointments.length,
      multiCoachClubs,
      classificationNote:
        "Multiple appointments per club retained; open end_date rows are current; deferred undated staff were not invented as head coaches in 6.3B",
    };

    // --- Enrichment / expansion plans (no live calls) ---
    evidence.enrichmentStrategy = {
      sources: [
        {
          provider: "api_football",
          endpoints: ["/players?team=&season=", "/players?id="],
          fields: ["dob", "nationality", "height", "weight"],
          cost: "Paginated per team/season — prefer team+season pages over 228 single-id calls",
          identity: "Existing AF external ids on all 228 players",
          availability: "Verified squads; detailed players season-dependent / plan-dependent",
        },
        {
          provider: "football_data",
          endpoints: ["/teams/{id}", "/persons/{id}"],
          fields: ["dob", "nationality", "position", "shirt"],
          cost: "1 team call yields full squad metadata when FD quota available; person for depth",
          identity: "Need FD person ids from team.squad — create mappings after strong match",
          availability: "Blocked today by internal 10/day SqlStore default until quota config approval",
        },
        {
          provider: "wikidata",
          endpoints: ["SPARQL"],
          fields: ["dob", "birthplace", "citizenship", "height"],
          cost: "Bounded SPARQL batches; license attribution required",
          identity: "Ambiguous without DOB — defer name-only",
          availability: "Supported capability; no live probe in 6.3C.1",
        },
        {
          provider: "statsbomb",
          endpoints: ["Open Data lineups"],
          fields: ["limited bio"],
          cost: "Static datasets only for open competitions",
          identity: "Competition coverage limited",
          availability: "Not primary for bio enrichment",
        },
      ],
      crossProviderMatching: {
        order: [
          "exact external mapping",
          "verified cross-provider link",
          "strong evidence (name+DOB[+nat+club observation])",
          "indexed candidates",
          "manual review",
        ],
        constraint:
          "Most of 228 lack DOB/nationality — do not name-only merge; enrich AF first then cross-map",
      },
    };

    evidence.phase63c2Plan = {
      scope: "Enrich existing 228 players + optional Al Nassr observation squad",
      proposedCeilings: {
        maxExternalRequests: 30,
        maxIngestionRecords: 1500,
        maxStorageBytes: 5 * 1024 * 1024,
      },
      estimatedRequests: {
        afPlayerPagesFor7Clubs: "7–21 (team+season pages depending on pagination)",
        alNassrSquadCoach: 2,
        fdTeamSquadsIfQuotaFixed: "0–7",
        totalLikely: "10–25",
      },
      estimatedRecords: "400–900 (updates + nationalities + mappings + provenance)",
      estimatedStorageGrowthMiB: "0.5–2",
      requiredApprovals: [
        "OWNER_PHASE63C2_API_OK",
        "OWNER_PHASE63C2_IMPORT_OK",
      ],
      execute: false,
    };

    evidence.phase63c3Plan = {
      scope: "~30 cumulative featured clubs (add ~23 beyond current 7)",
      prioritizeCountries: ["GB", "ES", "IT", "DE", "FR", "BR", "SA"],
      estimate: {
        additionalClubs: 23,
        additionalPlayers: "600–900",
        additionalCoaches: "25–60",
        apiRequests: "50–80 (if AF squads+coaches per club; over 30 needs multi-phase)",
        memberships: "600–900 observation-dated",
        storageGrowthMiB: "3–8",
        persistenceDurationAt5pps: "2–4 minutes bulk path; hours on old per-entity path",
      },
      execute: false,
      requiredApprovals: ["OWNER_PHASE63C3_API_OK", "OWNER_PHASE63C3_IMPORT_OK"],
    };

    evidence.testDatasetStrategy = {
      problem: "TEST branch lacked most production clubs during 6.3B",
      approach: [
        "Do not reset/overwrite TEST branch",
        "Add TEST-only synthetic fixtures for missing club/country/competition/season dependencies",
        "Optional: seed from restore DB read-only export of non-sensitive structural rows under approval",
        "Rehearse imports against fixtures with explicit test target clients",
      ],
      implementedInPhase:
        "bulk persist benchmarks use synthetic players + existing TEST Arsenal club when present",
    };

    evidence.ownerApprovalContracts = {
      productionCorrections: [
        "OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_OK",
        "OWNER_PHASE63C1_SAUDI307_CORRECTION_OK",
        "OWNER_PHASE63C1_STADIUM1374_CORRECTION_OK",
        "OWNER_PHASE63C1_QUOTA_CONFIG_OK",
      ],
      liveEnrichment: ["OWNER_PHASE63C2_API_OK", "OWNER_PHASE63C2_IMPORT_OK"],
      expandedSquads: ["OWNER_PHASE63C3_API_OK", "OWNER_PHASE63C3_IMPORT_OK"],
      note: "Do not reuse Phase 6.3B tokens",
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    // planning evidence will be merged with benchmarks later; write audit core now
    await writeFile(
      join(outDir, "phase63c1-integrity-audit.json"),
      JSON.stringify(evidence, null, 2),
    );
    console.log(
      JSON.stringify(
        {
          ok: evidence.baseline && (evidence.baseline as { ok?: boolean }).ok === true,
          baseline: evidence.baseline,
          bundesligaCountry: bl1?.country_iso2,
          saudiMappings: af307Maps.length,
          stadiumMappings: stadiumMaps.length,
          alNassrSafeObservationPossible: true,
          fdDailyLimitInternal: fdProvider?.defaultDailyLimit,
        },
        null,
        2,
      ),
    );
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
