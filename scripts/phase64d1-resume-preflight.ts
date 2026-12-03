/**
 * Read-only Phase 6.4D.1-R capacity, checksum, and baseline check.
 * Does not restore, create databases, or call football providers.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertAllPhase64d1Approvals } from "./phase64d1/approvals";
import { parseFootballDataScore } from "./phase64d1/semantics";
import {
  CL_DATASETS,
  EXPECTED_EXTRA_TIME_SCORES,
  EXPECTED_FIXTURES,
  EXPECTED_PENALTY_SHOOTOUTS,
  FD_COMPETITION_ID,
  RESUME_MAX_STORAGE_BYTES,
  RESUME_PHASE,
} from "./phase64d1/resume";
import {
  EXPECTED_BASELINE,
  PHASE64C_BACKUP_BYTES,
  PHASE64C_BACKUP_OBJECT_KEY,
  PHASE64C_BACKUP_SHA256,
} from "./phase64d1/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d1");
const PAGE_DRIFT_BYTES = 1024 * 1024;

function sha(body: string) {
  return createHash("sha256").update(body).digest("hex");
}

async function main() {
  const approvals = assertAllPhase64d1Approvals();
  const previous = existsSync(join(OPS, "phase64d1-capacity-evidence.json"))
    ? JSON.parse(readFileSync(join(OPS, "phase64d1-capacity-evidence.json"), "utf8"))
    : null;
  const restoreEv = existsSync(join(OPS, "phase64d1-phase64c-restore-evidence.json"))
    ? JSON.parse(readFileSync(join(OPS, "phase64d1-phase64c-restore-evidence.json"), "utf8"))
    : null;
  const accounting = existsSync(join(OPS, "phase64d1-request-accounting.json"))
    ? JSON.parse(readFileSync(join(OPS, "phase64d1-request-accounting.json"), "utf8"))
    : null;

  const checksums = [];
  let fixtures = 0;
  let extraTime = 0;
  let penalties = 0;
  const competitionIds = new Set<string>();
  const durations: Record<string, number> = {};
  for (const spec of CL_DATASETS) {
    const rawPath = join(CACHE, `fd-CL-${spec.year}.json`);
    const body = await readFile(rawPath, "utf8");
    const digest = sha(body);
    const payload = JSON.parse(body) as {
      competition?: { id?: number; name?: string; code?: string };
      matches?: unknown[];
    };
    competitionIds.add(String(payload.competition?.id ?? ""));
    let fileEt = 0;
    let filePen = 0;
    for (const item of payload.matches ?? []) {
      fixtures += 1;
      const score = (item as { score?: unknown }).score;
      const parsed = parseFootballDataScore(score);
      const duration = String((score as { duration?: string } | undefined)?.duration ?? "REGULAR");
      durations[duration] = (durations[duration] ?? 0) + 1;
      if (parsed.homeEt != null) {
        extraTime += 1;
        fileEt += 1;
      }
      if (parsed.homePen != null) {
        penalties += 1;
        filePen += 1;
      }
    }
    checksums.push({
      season: spec.label,
      file: `fd-CL-${spec.year}.json`,
      sha256: digest,
      expected: spec.sha256,
      match: digest === spec.sha256,
      competitionId: payload.competition?.id ?? null,
      competitionCode: payload.competition?.code ?? null,
      extraTime: fileEt,
      penalties: filePen,
      rawMatches: payload.matches?.length ?? 0,
    });
  }
  const checksumsOk = checksums.every((row) => row.match);
  const competitionIdOk = competitionIds.size === 1 && competitionIds.has(FD_COMPETITION_ID);
  const scoreCountsOk =
    fixtures === EXPECTED_FIXTURES &&
    extraTime === EXPECTED_EXTRA_TIME_SCORES &&
    penalties === EXPECTED_PENALTY_SHOOTOUTS;

  const restoreOk =
    restoreEv?.backupRecoverable === true &&
    restoreEv?.checksumSha256 === PHASE64C_BACKUP_SHA256 &&
    restoreEv?.objectKey === PHASE64C_BACKUP_OBJECT_KEY &&
    restoreEv?.byteSize === PHASE64C_BACKUP_BYTES &&
    restoreEv?.verification?.footballCounts?.matches === EXPECTED_BASELINE.matches &&
    restoreEv?.verification?.footballCounts?.scored === EXPECTED_BASELINE.fullTimeScores &&
    restoreEv?.verification?.foreignKeyCount === EXPECTED_BASELINE.foreignKeys &&
    restoreEv?.verification?.footballOk === true;

  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim() ?? "";
  const restoreHost = restoreUrl ? parseEndpointIdentity(restoreUrl).hostFingerprint : "";
  const pooled = postgres(process.env.TEST_DATABASE_URL!, {
    max: 1,
    connect_timeout: 20,
    idle_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    if (
      !primaryHost.includes("blue-frog") ||
      !testHost.includes("holy-rice") ||
      !restoreHost.includes("tiny-waterfall") ||
      primaryHost === testHost ||
      testHost.includes("dark-tooth") ||
      restoreHost.includes("dark-tooth")
    ) {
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
    const actual = Object.fromEntries(Object.entries(counts[0]!).map(([k, v]) => [k, Number(v)]));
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
    const footballDiffs = pairs.filter(([, a, exp]) => a !== exp).map(([k, a, exp]) => `${k}: ${a} expected ${exp}`);
    const byteDrift = actual.database_bytes - e.databaseBytes;
    const byteDriftOk = Math.abs(byteDrift) <= PAGE_DRIFT_BYTES;
    const testBytes = Number((await test.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const restoreSql = postgres(restoreUrl, {
      max: 1,
      connect_timeout: 30,
      idle_timeout: 10,
      onnotice: () => undefined,
    });
    let restoreInventory: Record<string, unknown> = { skipped: true };
    try {
      const dbs = await restoreSql`
        select datname, pg_database_size(datname)::bigint as bytes
        from pg_database where datistemplate = false order by datname
      `;
      restoreInventory = {
        hostFingerprint: restoreHost,
        databases: dbs.map((d) => ({ name: String(d.datname), sqlBytes: Number(d.bytes) })),
        sqlBytesSum: dbs.reduce((sum, d) => sum + Number(d.bytes), 0),
        partialDatabasePreserved: "football_hub_phase64b_secondary_restore",
        historyRestorePresent: dbs.some((d) => String(d.datname) === "football_hub_phase64c_history_restore"),
      };
    } finally {
      await restoreSql.end({ timeout: 5 });
    }
    const restoreSum = Number((restoreInventory as { sqlBytesSum?: number }).sqlBytesSum ?? 0);
    const knownSql = actual.database_bytes + testBytes + restoreSum;
    const planning = knownSql + RESUME_MAX_STORAGE_BYTES;
    const limit = 1_073_741_824;
    const reserve = limit - planning;
    const stress = Math.round(knownSql * 1.5) + RESUME_MAX_STORAGE_BYTES;
    const stressReserve = limit - stress;
    const displayedCompute = { production: 2.85, test: 0.19, restore: 0.61, total: 3.65 };
    const computeRemaining = 100 - displayedCompute.total;
    const branchThreat = false;
    const capacityOk =
      footballDiffs.length === 0 &&
      byteDriftOk &&
      checksumsOk &&
      scoreCountsOk &&
      competitionIdOk &&
      restoreOk &&
      computeRemaining >= 10 &&
      reserve >= 200 * 1024 * 1024 &&
      stressReserve > 0 &&
      !branchThreat;
    const gateF = {
      ok: capacityOk,
      resume: RESUME_PHASE,
      computeHoursKnown: true,
      computeSource: "owner Console screenshot supplied for Phase 6.4D.1-R",
      displayedComputeHours: displayedCompute,
      estimatedRemainingComputeHours: computeRemaining,
      computeAssumption:
        "3.65 CU-hours is the sum of the three displayed branch readings. Remaining 96.35 assumes those readings are the full current billing period.",
      productionDisplayedStorageMb: 75.3,
      productionDisplayedStorageIsNotProjectWide: true,
      testStorageDisplayed: false,
      restoreStorageDisplayed: false,
      sqlIsNotBillableStorage: true,
      knownSqlBytes: knownSql,
      planningBytes: planning,
      onePointFiveStressBytes: stress,
      reserveBytes: reserve,
      stressReserveBytes: stressReserve,
      ownerStorageLimitBytes: limit,
      noNewDatabase: true,
      growthCeilingBytes: RESUME_MAX_STORAGE_BYTES,
      blocker: capacityOk
        ? null
        : "Refreshed capacity is not sufficient for the 5 MiB resume.",
      uncertainty: [
        "Project-wide Neon billable storage was not displayed. Production shows 75.3 MB for that branch only.",
        "TEST and restore branch storage were not displayed, so their SQL sizes are the conservative inventory.",
        "SQL database size is not Neon billable storage. A 1.5× stress of the SQL sum is the operational reserve test.",
        "Compute remaining assumes the screenshot covers every branch in the current billing period.",
      ],
    };
    const evidence = {
      phase: RESUME_PHASE,
      at: new Date().toISOString(),
      approvals,
      ownerConsole: {
        project: "football-hub",
        plan: "Free",
        monthlyUsd: 0,
        storageLimitBytes: limit,
        computeAllowanceHours: 100,
        branchLimit: 10,
        branchesUsed: 3,
        autoscaling: "0.25-2 CU",
        capturedFor: "Phase 6.4D.1-R",
        production: { storageDisplayedMb: 75.3, computeHours: 2.85, status: "Active", expiration: "Never" },
        test: { computeHours: 0.19, status: "Idle", expiration: "13 days", storageDisplayed: false },
        restore: { computeHours: 0.61, status: "Idle", expiration: "13 days", storageDisplayed: false },
      },
      previousGateF: previous?.gateF ?? null,
      previousStoragePlanningBytes: previous?.gateF?.storagePlanningBytes ?? 414_351_360,
      targets: {
        primaryHost,
        testHost,
        restoreHost,
        testDirectDatabase: String(testDirect[0]?.db),
        testPooledDatabase: String(testPooled[0]?.db),
      },
      gateA: {
        ok: String(testDirect[0]?.db) === "neondb" && String(testPooled[0]?.db) === "neondb",
      },
      gateB: { ok: restoreOk, reusedEvidence: true, restoreDatabase: "football_hub_phase64c_history_restore" },
      baseline: {
        footballDiffs,
        byteDrift,
        byteDriftOk,
        byteDriftNote: byteDriftOk
          ? "Football counts match. Byte drift within 1 MiB is page-level and is not a football-data change."
          : "Primary SQL size moved by more than 1 MiB.",
        primarySqlBytes: actual.database_bytes,
      },
      testSqlBytes: testBytes,
      restoreInventory,
      checksums,
      scoreRevalidation: {
        fixtures,
        extraTime,
        penalties,
        durations,
        competitionIds: [...competitionIds],
        competitionIdOk,
        scoreCountsOk,
        attribution: "Football-Data.org terms require attribution. Cached payloads are not redistributed as an open dataset.",
      },
      requestAccountingUnchanged: accounting,
      resumeHttp: 0,
      branchExpiration: {
        production: "never",
        test: "13 days on the owner screenshot supplied for this resume",
        restore: "13 days on the owner screenshot supplied for this resume",
        threatensThisRun: branchThreat,
      },
      gateF,
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d1-capacity-evidence.json"), JSON.stringify(evidence, null, 2));
    const scoreAudit = existsSync(join(OPS, "phase64d1-score-semantics-audit.json"))
      ? JSON.parse(readFileSync(join(OPS, "phase64d1-score-semantics-audit.json"), "utf8"))
      : {};
    await writeFile(
      join(OPS, "phase64d1-score-semantics-audit.json"),
      JSON.stringify(
        {
          ...scoreAudit,
          resumeRevalidation: {
            phase: RESUME_PHASE,
            at: evidence.at,
            fixtures,
            extraTimeScores: extraTime,
            penaltyShootouts: penalties,
            durations,
            expectedExtraTime: EXPECTED_EXTRA_TIME_SCORES,
            expectedPenalties: EXPECTED_PENALTY_SHOOTOUTS,
            countsMatch: scoreCountsOk,
            rule: "regularTime is the regulation score. extraTime in the payload is the added period only and is stored as regularTime plus that period. PENALTY_SHOOTOUT fullTime includes shootout goals and is not stored.",
          },
        },
        null,
        2,
      ),
    );
    console.log(JSON.stringify({
      ok: capacityOk && evidence.gateA.ok,
      footballDiffs,
      byteDrift,
      checksumsOk,
      scoreCountsOk,
      extraTime,
      penalties,
      gateF: { ok: gateF.ok, reserveBytes: reserve, stressReserveBytes: stressReserve, knownSqlBytes: knownSql },
    }, null, 2));
    if (!capacityOk || !evidence.gateA.ok) process.exit(2);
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
