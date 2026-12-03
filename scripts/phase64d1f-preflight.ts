/** Read-only Phase 6.4D.1-F baseline, capacity, identity, and retention evidence. */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { headObject } from "../src/lib/storage/retrieve";
import { assertAllPhase64d1fApprovals } from "./phase64d1f/approvals";
import { decideClubIdentity } from "./phase64d1f/identity";
import {
  APPROVED_CLUBS,
  BACKUP_OBJECT_KEY,
  CL_DATASETS,
  EXPECTED_BASELINE,
  MAX_STORAGE_BYTES,
  RESUME_PHASE,
} from "./phase64d1f/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d1");
const PAGE_DRIFT_BYTES = 1024 * 1024;

type Norm = {
  team1: string;
  team2: string;
  homeProviderId: string | null;
  awayProviderId: string | null;
  externalId: string;
  roundName: string | null;
  stage: string;
  kickoffAt: string;
  kickoffPrecision: string;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
};

const KNOWN_BACKUPS = [
  { key: BACKUP_OBJECT_KEY, database: "football_hub_phase64d1_uefa_restore", status: "uploaded_not_yet_restore_verified" },
  { key: "postgres/2026-12-03/phase64c-brazil-saudi-history.dump", database: "football_hub_phase64c_history_restore", status: "restore_verified" },
  { key: "postgres/2026-12-02/phase64b-secondary-history.dump", database: "football_hub_phase64c_restore", status: "restore_verified_in_6.4c" },
  { key: "postgres/2026-12-02/phase64a-historical.dump", database: "football_hub_phase64a_historical_restore", status: "restore_verified_in_6.4b" },
];

async function main() {
  const approvals = assertAllPhase64d1fApprovals();
  const checksums = [];
  const fixtures: Array<Record<string, unknown>> = [];
  for (const spec of CL_DATASETS) {
    const body = await readFile(join(CACHE, `fd-CL-${spec.year}.json`), "utf8");
    const digest = createHash("sha256").update(body).digest("hex");
    checksums.push({ year: spec.year, sha256: digest, ok: digest === spec.sha256 });
    const rows = JSON.parse(await readFile(join(CACHE, `norm-fd-uefa-champions-league-${spec.year}.json`), "utf8")) as Norm[];
    const names = new Set<string>(APPROVED_CLUBS.map((club) => club.name));
    for (const row of rows) {
      if (!names.has(row.team1) && !names.has(row.team2)) continue;
      const blocker = [row.team1, row.team2].filter((name) => names.has(name));
      fixtures.push({
        providerMatchId: row.externalId,
        season: spec.label,
        stage: row.stage,
        roundName: row.roundName,
        home: row.team1,
        away: row.team2,
        homeProviderId: row.homeProviderId,
        awayProviderId: row.awayProviderId,
        kickoffAt: row.kickoffAt,
        kickoffPrecision: row.kickoffPrecision,
        scores: { ft: [row.homeFt, row.awayFt], et: [row.homeEt, row.awayEt], pen: [row.homePen, row.awayPen] },
        blockingClubs: blocker,
        originalDeferralReason: "existing_name_without_provider_id",
      });
    }
  }
  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim() ?? "";
  const restoreHost = restoreUrl ? parseEndpointIdentity(restoreUrl).hostFingerprint : "";
  const pooled = postgres(process.env.TEST_DATABASE_URL!, { max: 1, connect_timeout: 20, onnotice: () => undefined });
  try {
    if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall") || testHost.includes("dark-tooth")) {
      throw new Error("target mismatch");
    }
    const testDirect = await test.sql`select current_database() as db`;
    const testPooled = await pooled`select current_database() as db`;
    const counts = await primary.sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.regions) as regions,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.seasons) as core_seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind='club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from matches.matches m where not exists (
          select 1 from matches.match_scores s where s.match_id=m.id and s.home_score_ft is not null and s.away_score_ft is not null
        )) as fixtures_without_ft,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_positions) as player_positions,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.coach_nationalities) as coach_nationalities,
        (select count(*)::int from core.player_season_memberships) as player_memberships,
        (select count(*)::int from core.coach_appointments) as coach_appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status='open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status='resolved') as resolved_conflicts,
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type='BASE TABLE') as application_tables,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const actual = Object.fromEntries(Object.entries(counts[0]!).map(([key, value]) => [key, Number(value)]));
    const e = EXPECTED_BASELINE;
    const pairs: Array<[string, number, number]> = [
      ["countries", actual.countries, e.countries],
      ["regions", actual.regions, e.regions],
      ["competitions", actual.competitions, e.competitions],
      ["active_competitions", actual.active_competitions, e.activeCompetitions],
      ["core_seasons", actual.core_seasons, e.coreSeasons],
      ["competition_seasons", actual.competition_seasons, e.competitionSeasons],
      ["clubs", actual.clubs, e.clubs],
      ["profiles", actual.profiles, e.profiles],
      ["stadiums", actual.stadiums, e.stadiums],
      ["participants", actual.participants, e.participants],
      ["matches", actual.matches, e.matches],
      ["scored", actual.scored, e.fullTimeScores],
      ["fixtures_without_ft", actual.fixtures_without_ft, e.fixturesWithoutFt],
      ["players", actual.players, e.players],
      ["coaches", actual.coaches, e.coaches],
      ["player_positions", actual.player_positions, e.playerPositions],
      ["player_nationalities", actual.player_nationalities, e.playerNationalities],
      ["coach_nationalities", actual.coach_nationalities, e.coachNationalities],
      ["player_memberships", actual.player_memberships, e.playerMemberships],
      ["coach_appointments", actual.coach_appointments, e.coachAppointments],
      ["external_ids", actual.external_ids, e.externalIds],
      ["provenance", actual.provenance, e.provenance],
      ["open_conflicts", actual.open_conflicts, e.openConflicts],
      ["resolved_conflicts", actual.resolved_conflicts, e.resolvedConflicts],
      ["application_tables", actual.application_tables, e.applicationTables],
    ];
    const footballDiffs = pairs.filter(([, got, expected]) => got !== expected).map(([key, got, expected]) => `${key}: ${got} expected ${expected}`);
    const byteDrift = actual.database_bytes - e.databaseBytes;
    const names = APPROVED_CLUBS.map((club) => club.name);
    const fdIds = APPROVED_CLUBS.map((club) => club.fdId);
    const clubs = await primary.sql`
      select t.id::text, t.entity_id::text as entity_id, t.name, t.slug, c.iso2, p.city
      from core.teams t
      left join core.countries c on c.id = t.country_id
      left join core.club_profiles p on p.team_id = t.id
      where t.team_kind = 'club' and t.name = any(${names}::text[])
    `;
    const comps = await primary.sql`
      select t.name, comp.slug
      from core.teams t
      join core.competition_participants cp on cp.team_id = t.id
      join core.competition_seasons cs on cs.id = cp.competition_season_id
      join core.competitions comp on comp.id = cs.competition_id
      where t.name = any(${names}::text[])
    `;
    const maps = await primary.sql`
      select t.name, e.provider_code, e.external_id, t.id::text as team_id
      from core.teams t
      join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id
      where t.name = any(${names}::text[])
    `;
    const owners = await primary.sql`
      select e.external_id, t.id::text as team_id, t.name
      from ingestion.external_entity_ids e
      left join core.teams t on t.entity_id = e.canonical_entity_id
      where e.provider_code = 'football_data'
        and e.entity_kind in ('club', 'team')
        and e.external_id = any(${fdIds}::text[])
    `;
    const persisted = await primary.sql`
      select external_id from ingestion.external_entity_ids
      where provider_code = 'football_data' and entity_kind = 'match'
        and external_id = any(${fixtures.map((row) => String(row.providerMatchId))}::text[])
    `;
    const decisions = APPROVED_CLUBS.map((spec) => {
      const candidates = clubs
        .filter((club) => String(club.name) === spec.name)
        .map((club) => ({
          id: String(club.id),
          name: String(club.name),
          iso2: club.iso2 == null ? null : String(club.iso2),
          competitionSlugs: [...new Set(comps.filter((row) => String(row.name) === spec.name).map((row) => String(row.slug)))],
        }));
      const domestic = maps.find((row) => String(row.name) === spec.name && String(row.provider_code) === "openfootball");
      const owner = owners.find((row) => String(row.external_id) === spec.fdId);
      const decision = decideClubIdentity({
        fdName: spec.name,
        fdId: spec.fdId,
        expectedIso2: spec.expectedIso2,
        candidates,
        fdIdOwnerId: owner?.team_id ? String(owner.team_id) : null,
        openFootballCountry: spec.openFootballCountry,
        domesticExternalId: domestic ? String(domestic.external_id) : null,
      });
      return {
        ...spec,
        canonicalClubId: candidates[0]?.id ?? null,
        slug: clubs.find((club) => String(club.name) === spec.name)?.slug ?? null,
        storedIso2: candidates[0]?.iso2 ?? null,
        city: clubs.find((club) => String(club.name) === spec.name)?.city ?? null,
        competitionSlugs: candidates[0]?.competitionSlugs ?? [],
        existingMappings: maps.filter((row) => String(row.name) === spec.name).map((row) => ({
          provider: String(row.provider_code),
          externalId: String(row.external_id),
        })),
        decision,
      };
    });
    const testBytes = Number((await test.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const restoreSql = postgres(restoreUrl, { max: 1, connect_timeout: 30, onnotice: () => undefined });
    let restoreInventory: Array<{ name: string; sqlBytes: number }> = [];
    try {
      const dbs = await restoreSql`
        select datname, pg_database_size(datname)::bigint as bytes
        from pg_database where datistemplate = false order by datname
      `;
      restoreInventory = dbs.map((row) => ({ name: String(row.datname), sqlBytes: Number(row.bytes) }));
    } finally {
      await restoreSql.end({ timeout: 5 });
    }
    const restoreSum = restoreInventory.reduce((sum, row) => sum + row.sqlBytes, 0);
    const knownSql = actual.database_bytes + testBytes + restoreSum;
    const estimatedNewRestore = actual.database_bytes;
    const planning = knownSql + estimatedNewRestore + MAX_STORAGE_BYTES;
    const limit = 1_073_741_824;
    const stress = Math.round((knownSql + estimatedNewRestore) * 1.5) + MAX_STORAGE_BYTES;
    const displayedCompute = 3.65;
    const importComputeEstimate = 225 / 3600 * 2;
    const adjustedUsed = displayedCompute + importComputeEstimate;
    const capacityOk =
      footballDiffs.length === 0 &&
      Math.abs(byteDrift) <= PAGE_DRIFT_BYTES &&
      checksums.every((row) => row.ok) &&
      fixtures.length === 51 &&
      limit - planning >= 200 * 1024 * 1024 &&
      limit - stress > 0 &&
      100 - adjustedUsed >= 10;
    const backupPresence: Array<Record<string, unknown>> = [];
    for (const item of KNOWN_BACKUPS) {
      try {
        const head = await headObject("backups", item.key);
        backupPresence.push({ ...item, existsInR2: true, bytes: head.ContentLength ?? null });
      } catch {
        backupPresence.push({ ...item, existsInR2: false, bytes: null });
      }
    }
    const retention = restoreInventory.map((row) => {
      const known = backupPresence.find((item) => item.database === row.name);
      const partial = row.name === "football_hub_phase64b_secondary_restore";
      return {
        name: row.name,
        sqlBytes: row.sqlBytes,
        backupObject: known?.key ?? null,
        existsInR2: known?.existsInR2 ?? null,
        complete: partial ? false : Boolean(known),
        verificationStatus: partial ? "incomplete_do_not_drop" : known?.status ?? "unassociated_branch_database",
        cleanupCandidate: partial ? false : row.name !== "neondb" && row.name !== "postgres" && Boolean(known?.existsInR2),
      };
    });
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d1f-capacity-evidence.json"), JSON.stringify({
      phase: RESUME_PHASE,
      at: new Date().toISOString(),
      approvals,
      ownerConsole: {
        plan: "Free",
        monthlyUsd: 0,
        storageLimitBytes: limit,
        computeAllowanceHours: 100,
        branchesUsed: 3,
        branchLimit: 10,
        productionDisplayedStorageMb: 75.3,
        displayedComputeHours: { production: 2.85, test: 0.19, restore: 0.61, total: displayedCompute },
        note: "Same owner readings supplied for this phase. They predate the 6.4D.1-R import. That import's wall time is estimated below and is not a new Console reading.",
        estimatedAdditionalComputeHoursSinceScreenshot: Number(importComputeEstimate.toFixed(3)),
        adjustedUsedHours: Number(adjustedUsed.toFixed(3)),
        estimatedRemainingHours: Number((100 - adjustedUsed).toFixed(3)),
      },
      targets: { primaryHost, testHost, restoreHost, testDirect: String(testDirect[0]?.db), testPooled: String(testPooled[0]?.db) },
      gateA: { ok: String(testDirect[0]?.db) === "neondb" && String(testPooled[0]?.db) === "neondb" },
      baseline: { footballDiffs, byteDrift, primarySqlBytes: actual.database_bytes },
      knownSqlBytes: knownSql,
      estimatedNewRestoreBytes: estimatedNewRestore,
      planningBytes: planning,
      stressBytes: stress,
      reserveBytes: limit - planning,
      branchExpiration: {
        production: "never",
        test: "13 days on the owner screenshot supplied for this phase",
        restore: "13 days on the owner screenshot supplied for this phase",
        sqlCannotReadExpiration: true,
        threatensThisRun: false,
      },
      checksums,
      gateF: { ok: capacityOk, resume: RESUME_PHASE, sqlIsNotBillableStorage: true },
    }, null, 2));
    await writeFile(join(OPS, "phase64d1f-club-identity-evidence.json"), JSON.stringify({
      phase: RESUME_PHASE,
      httpRequests: 0,
      decisions,
    }, null, 2));
    await writeFile(join(OPS, "phase64d1f-deferred-fixtures.json"), JSON.stringify({
      phase: RESUME_PHASE,
      count: fixtures.length,
      bySeason: {
        "2023/24": fixtures.filter((row) => row.season === "2023/24").length,
        "2024/25": fixtures.filter((row) => row.season === "2024/25").length,
        "2025/26": fixtures.filter((row) => row.season === "2025/26").length,
      },
      alreadyPersisted: persisted.map((row) => String(row.external_id)),
      fixtures,
    }, null, 2));
    await writeFile(join(OPS, "restore-database-retention-plan.json"), JSON.stringify({
      phase: RESUME_PHASE,
      execute: false,
      latestVerifiedBackupBeforeThisRestore: "postgres/2026-12-03/phase64c-brazil-saudi-history.dump",
      proposal: "Keep every private R2 dump. A later cleanup may drop restore databases whose dump still exists in R2 and whose verification succeeded, except football_hub_phase64b_secondary_restore, which is incomplete and must not be dropped without a separate approval.",
      databases: retention,
      backupPresence,
    }, null, 2));
    console.log(JSON.stringify({
      ok: capacityOk,
      footballDiffs,
      byteDrift,
      fixtures: fixtures.length,
      alreadyPersisted: persisted.length,
      decisions: decisions.map((row) => ({ name: row.name, decision: row.decision.decision, reason: row.decision.reason })),
      reserveBytes: limit - planning,
    }, null, 2));
    if (!capacityOk) process.exit(2);
  } finally {
    await pooled.end({ timeout: 5 });
    await primary.end();
    await test.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
