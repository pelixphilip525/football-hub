/**
 * Phase 5.1 isolated integration — TEST Neon only.
 * Concurrent minute+daily quota, production writers, match identity, checkpoint replay.
 * No live APIs. No primary writes.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";
import { createSqlStore } from "../src/lib/api-management/sql-store";
import { reserveQuota } from "../src/lib/api-management/quota-reservation";
import { createFakeClock } from "../src/lib/api-management/clock";
import { resetDbCache } from "../src/lib/db/client";
import { createProductionPersistCanonical } from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import {
  advanceCheckpointAfterCommit,
  loadCheckpoint,
} from "../src/lib/ingestion/checkpoints";
import { buildPhase6InitialImportPlan } from "../src/lib/ingestion/import-planner";
import { runImportPreflight } from "../src/lib/ingestion/import-preflight";
import { createMemoryStore } from "../src/lib/api-management/store";

type Result = { name: string; ok: boolean; detail?: string };

async function main() {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.error(JSON.stringify({ ok: false, code: gate.code, message: gate.message }));
    process.exit(2);
  }

  const { direct, pooled } = getTestBranchUrls();
  process.env.DATABASE_URL = pooled;
  process.env.DATABASE_URL_POOLED = pooled;
  process.env.DATABASE_URL_DIRECT = direct;
  resetDbCache();

  const sql = postgres(direct, { max: 6, onnotice: () => undefined });
  const results: Result[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };

  const groupId = crypto.randomUUID();
  const runTag = crypto.randomUUID().slice(0, 8);
  const countryIso = `Z${runTag[0]!}`.toUpperCase().slice(0, 2);
  const countryIso2 = /^[A-Z]{2}$/.test(countryIso) ? countryIso : "ZZ";

  try {
    // Optional unique index for rate windows (proposal); ignore if duplicates block
    try {
      await sql`
        create unique index if not exists rate_limit_windows_group_start_unique
        on system.rate_limit_windows (quota_group_id, window_start, window_seconds)
      `;
      mark("rate_limit_unique_index_test_branch", true);
    } catch (e) {
      mark(
        "rate_limit_unique_index_test_branch",
        false,
        e instanceof Error ? e.message : String(e),
      );
    }

    await sql`
      insert into system.api_quota_groups (id, provider_code, name, shared_allowance, daily_limit, minute_limit, reset_timezone)
      values (${groupId}, 'api_football', ${`p51-${runTag}`}, true, 100, 2, 'UTC')
    `;

    const store = createSqlStore(sql);
    const group = await store.getQuotaGroup(groupId);
    if (!group) throw new Error("quota group missing");

    const clock = createFakeClock(Date.parse("2026-06-01T12:00:00.000Z"));
    const windowStart = Math.floor(clock.now().getTime() / 60_000) * 60_000;

    const minuteAttempts = await Promise.all(
      [1, 2, 3].map(() =>
        store.tryReserveMinute(groupId, windowStart, 60, 1, 2),
      ),
    );
    const minuteOk = minuteAttempts.filter(Boolean).length;
    mark("concurrent_minute_reservation", minuteOk === 2, `successes=${minuteOk}`);

    // Atomic daily+minute: minute exhausted should not leave daily bump (fresh group day)
    const date = "2026-06-01";
    await sql`
      insert into system.api_usage_daily (quota_group_id, usage_date, reserved_count, confirmed_count)
      values (${groupId}, ${date}, 0, 0)
      on conflict (quota_group_id, usage_date) do update set reserved_count = 0, confirmed_count = 0
    `;
    // Fill minute window to limit
    // already at 2 from previous; next combined reserve should fail and roll back daily
    const before = await store.getOrCreateUsageDaily(groupId, date);
    const both = await store.tryReserveDailyAndMinute?.({
      quotaGroupId: groupId,
      usageDate: date,
      windowStartMs: windowStart,
      windowSeconds: 60,
      units: 1,
      dailyLimit: 100,
      minuteLimit: 2,
    });
    const after = await store.getOrCreateUsageDaily(groupId, date);
    mark(
      "daily_minute_atomic_rollback",
      both == null && after.reservedCount === before.reservedCount,
      `before=${before.reservedCount},after=${after.reservedCount}`,
    );

    // Duplicate reservation identity
    const r1 = await reserveQuota({
      store,
      quotaGroup: { ...group, minuteLimit: 100, dailyLimit: 100 },
      requestKey: `p51:${runTag}:req1`,
      clock: createFakeClock(Date.parse("2026-06-01T13:00:00.000Z")),
      owner: "w1",
    });
    const r2 = await reserveQuota({
      store,
      quotaGroup: { ...group, minuteLimit: 100, dailyLimit: 100 },
      requestKey: `p51:${runTag}:req1`,
      clock: createFakeClock(Date.parse("2026-06-01T13:00:00.000Z")),
      owner: "w2",
    });
    mark(
      "duplicate_request_key_blocks",
      r1.ok === true && r2.ok === false && r2.reason === "duplicate_in_flight",
      `r1=${r1.ok},r2=${"reason" in r2 ? r2.reason : "ok"}`,
    );

    // Production writers
    const { persistCanonical } = createProductionPersistCanonical({ sql });
    const countryHash = deterministicHash({ iso2: countryIso2, name: `Synth ${runTag}` });
    const c1 = await persistCanonical({
      entityKind: "country",
      merged: { iso2: countryIso2, name: `SynthLand ${runTag}` },
      contentHash: countryHash,
      action: "insert",
    });
    mark("writer_country", c1.ok === true, c1.ok ? c1.domainId : c1.message);

    const comp = await persistCanonical({
      entityKind: "competition",
      merged: {
        name: `Synth League ${runTag}`,
        slug: `synth-league-${runTag}`,
        competitionType: "league",
        countryIso2: countryIso2,
      },
      contentHash: deterministicHash({ slug: `synth-league-${runTag}` }),
      action: "insert",
    });
    mark("writer_competition", comp.ok === true, comp.ok ? comp.domainId : comp.message);

    const seasonLabel = `2099/00`;
    const season = await persistCanonical({
      entityKind: "competition_season",
      merged: {
        competitionId: comp.ok ? comp.domainId : null,
        seasonLabel,
        startYear: 2099,
        endYear: 2100,
        name: `synth-${runTag}`,
      },
      contentHash: deterministicHash({ season: runTag }),
      action: "insert",
    });
    mark("writer_competition_season", season.ok === true, season.ok ? season.domainId : season.message);

    const home = await persistCanonical({
      entityKind: "club",
      merged: {
        name: `Home FC ${runTag}`,
        slug: `home-fc-${runTag}`,
        teamKind: "club",
        countryIso2: countryIso2,
      },
      contentHash: deterministicHash({ club: `home-${runTag}` }),
      action: "insert",
    });
    const away = await persistCanonical({
      entityKind: "club",
      merged: {
        name: `Away FC ${runTag}`,
        slug: `away-fc-${runTag}`,
        teamKind: "club",
        countryIso2: countryIso2,
      },
      contentHash: deterministicHash({ club: `away-${runTag}` }),
      action: "insert",
    });
    mark(
      "writer_clubs",
      home.ok === true && away.ok === true,
      home.ok && away.ok ? `${home.domainId},${away.domainId}` : "fail",
    );

    const unsupported = await persistCanonical({
      entityKind: "transfer",
      merged: {},
      contentHash: "x",
      action: "insert",
    });
    mark(
      "unsupported_transfer_explicit",
      unsupported.ok === false && unsupported.reason === "unsupported",
    );

    if (season.ok && home.ok && away.ok) {
      const kickoff = "2099-08-01T15:00:00.000Z";
      const matchPayload = {
        competitionSeasonId: season.domainId,
        homeTeamId: home.domainId,
        awayTeamId: away.domainId,
        kickoffAt: kickoff,
        status: "scheduled",
        homeScoreFt: null,
        awayScoreFt: null,
      };
      const hash = deterministicHash(matchPayload);
      const [m1, m2] = await Promise.all([
        persistCanonical({
          entityKind: "match",
          merged: matchPayload,
          contentHash: hash,
          action: "insert",
          canonicalId: crypto.randomUUID(),
        }),
        persistCanonical({
          entityKind: "match",
          merged: matchPayload,
          contentHash: hash,
          action: "insert",
          canonicalId: crypto.randomUUID(),
        }),
      ]);
      // Without shared external id, two inserts may both succeed — identity lock reduces races on same key
      // Reprocess identical content with same canonical id should be unchanged
      if (m1.ok) {
        const again = await persistCanonical({
          entityKind: "match",
          merged: matchPayload,
          contentHash: hash,
          action: "update",
          canonicalId: m1.canonicalId,
        });
        mark(
          "match_unchanged_reprocess",
          again.ok === true && again.action === "unchanged",
          again.ok ? again.action : again.message,
        );
      } else {
        mark("match_unchanged_reprocess", false, m1.ok ? "" : m1.message);
      }
      mark(
        "match_concurrent_inserts",
        m1.ok === true &&
          m2.ok === true &&
          m1.domainId === m2.domainId,
        m1.ok && m2.ok
          ? `m1=${m1.domainId},m2=${m2.domainId}`
          : `m1=${m1.ok},m2=${m2.ok}`,
      );
    }

    // Checkpoint advance only after "commit"
    await advanceCheckpointAfterCommit({
      workload: "fixture_sync",
      provider: "api_football",
      coverage: { seasonLabel: `2099/${runTag}`, page: 1, cursor: "p51" },
      cursor: "p51",
      status: "completed",
    });
    const cp = await loadCheckpoint("fixture_sync", "api_football");
    mark(
      "checkpoint_after_commit",
      cp?.cursor === "p51" && cp.status === "completed",
      cp?.cursor ?? "missing",
    );

    // Preflight fail-closed
    const plan = buildPhase6InitialImportPlan();
    const pre = runImportPreflight({
      ownerApprovalToken: null,
      expectedApprovalToken: "OWNER_OK",
      databaseTarget: "isolated_test",
      store,
      durableSqlStore: true,
      providerCode: "api_football",
      entityKinds: ["country", "match"],
      estimatedApiRequests: plan.totals.estimatedApiRequests,
      maxApiRequests: 100,
      estimatedRecords: 1000,
      maxRecords: 5000,
      batchSize: 25,
      maxBatchSize: 100,
      backupRecoverable: false,
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: true,
      dependenciesReady: true,
    });
    mark("preflight_blocks_without_approval", pre.ok === false);

    const memBlocked = runImportPreflight({
      ownerApprovalToken: "OWNER_OK",
      expectedApprovalToken: "OWNER_OK",
      databaseTarget: "isolated_test",
      store: createMemoryStore(),
      durableSqlStore: false,
      providerCode: "api_football",
      entityKinds: ["country"],
      estimatedApiRequests: 1,
      maxApiRequests: 10,
      estimatedRecords: 10,
      maxRecords: 100,
      batchSize: 10,
      maxBatchSize: 50,
      backupRecoverable: true,
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: true,
      dependenciesReady: true,
    });
    mark("preflight_blocks_memory_store", memBlocked.ok === false);

    // Cleanup synth
    await sql`delete from matches.matches where round_name is null and content_hash is not null and kickoff_at >= '2099-01-01'`;
    await sql`delete from core.competition_seasons where name is null and created_at > now() - interval '1 hour'`;
    // safer cleanup by slug/tag
    await sql`delete from core.teams where slug like ${`home-fc-${runTag}`} or slug like ${`away-fc-${runTag}`}`;
    await sql`delete from core.competitions where slug like ${`synth-league-${runTag}`}`;
    await sql`delete from core.competition_seasons where name like ${`synth-${runTag}`}`;
    await sql`delete from core.seasons where label = ${seasonLabel}`;
    await sql`delete from core.countries where iso2 = ${countryIso2} and name like ${`SynthLand ${runTag}`}`;
    await sql`delete from core.entity_registry where canonical_key like ${`%${runTag}%`} or slug like ${`%${runTag}%`}`;
    await sql`delete from ingestion.sync_checkpoints where provider = 'api_football' and cursor = 'p51'`;
    await sql`delete from system.rate_limit_windows where quota_group_id = ${groupId}`;
    await sql`delete from system.api_usage_daily where quota_group_id = ${groupId}`;
    await sql`delete from system.distributed_locks where lock_key like ${`quota:reserve:p51:${runTag}%`}`;
    await sql`delete from system.api_quota_groups where id = ${groupId}`;
    mark("cleanup", true);
  } catch (e) {
    mark("fatal", false, e instanceof Error ? e.message : String(e));
  } finally {
    await sql.end({ timeout: 5 });
    resetDbCache();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        target: "isolated-test-branch",
        phase: "5.1",
        passed: results.filter((r) => r.ok).length,
        failed: failed.length,
        importPlanApiEstimate: buildPhase6InitialImportPlan().totals.estimatedApiRequests,
        results,
      },
      null,
      2,
    ),
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
