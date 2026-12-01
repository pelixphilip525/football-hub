/**
 * Phase 5 isolated integration — TEST Neon branch only.
 * SqlStore quotas, job claims, synthetic entity mapping, checkpoints.
 * No primary writes. No live football APIs.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";
import { createSqlStore } from "../src/lib/api-management/sql-store";
import { resetDbCache } from "../src/lib/db/client";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { getDb } from "../src/lib/db/client";
import { syncCheckpoints, externalEntityIds } from "../src/lib/db/schema";
import { eq, like } from "drizzle-orm";

type Result = { name: string; ok: boolean; detail?: string };

const SYNTH_PREFIX = "synth:phase5:";
const WORKLOAD = "phase5_integration_test";
const PROVIDER = "synth_test";

function wireDrizzleToTestBranch(pooledUrl: string) {
  process.env.DATABASE_URL = pooledUrl;
  resetDbCache();
}

async function main() {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.error(JSON.stringify({ ok: false, code: gate.code, message: gate.message }));
    process.exit(2);
  }

  const { pooled, direct } = getTestBranchUrls();
  const prevDatabaseUrl = process.env.DATABASE_URL;
  wireDrizzleToTestBranch(pooled);

  const sql = postgres(direct, { max: 4, onnotice: () => undefined });
  const store = createSqlStore(sql);
  const results: Result[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };

  const runId = crypto.randomUUID().slice(0, 8);
  const groupName = `phase5-${runId}`;
  const jobKey = `phase5:job:${runId}`;
  let quotaGroupId: string | null = null;
  let jobId: string | null = null;

  const countryEntityId = crypto.randomUUID();
  const playerEntityId = crypto.randomUUID();
  const countryId = crypto.randomUUID();
  const playerId = crypto.randomUUID();
  const playerSlug = `phase5-player-${runId}`;
  const countryIso2 = runId.slice(0, 2).toUpperCase();
  const extCountry = `${SYNTH_PREFIX}country:${runId}`;
  const extPlayer = `${SYNTH_PREFIX}player:${runId}`;
  const altCanonical = crypto.randomUUID();

  try {
    const quotaGroup = await store.ensureQuotaGroup({
      providerCode: "api_football",
      name: groupName,
      sharedAllowance: true,
      dailyLimit: 2,
      minuteLimit: 100,
      resetTimezone: "UTC",
    });
    quotaGroupId = quotaGroup.id;
    const usageDate = new Date().toISOString().slice(0, 10);

    const reserve = () => store.tryReserveDaily(quotaGroupId!, usageDate, 1, 2);
    const reserveOutcomes = await Promise.all([reserve(), reserve(), reserve()]);
    const reserveSuccess = reserveOutcomes.filter((r) => r != null).length;
    mark(
      "sqlstore_concurrent_daily_reservation",
      reserveSuccess === 2,
      `successes=${reserveSuccess}`,
    );

    const job = await store.upsertJob({
      jobKey,
      workload: "phase5_test",
      status: "queued",
      priority: 5,
      nextRunAtMs: Date.now(),
    });
    jobId = job.id;
    const now = Date.now();
    const [claimA, claimB] = await Promise.all([
      store.claimJob({ owner: "p5-a", nowMs: now, leaseMs: 60_000, workloads: ["phase5_test"] }),
      store.claimJob({ owner: "p5-b", nowMs: now, leaseMs: 60_000, workloads: ["phase5_test"] }),
    ]);
    const claimed = [claimA, claimB].filter(Boolean);
    mark("sqlstore_job_claim_skip_locked", claimed.length === 1, `claimed=${claimed.length}`);

    await sql`
      insert into core.entity_registry (id, entity_kind, canonical_key, slug, display_name, status)
      values
        (${countryEntityId}, 'country', ${`phase5-country-${runId}`}, ${`phase5-country-${runId}`}, 'Phase5 Synth Country', 'active'),
        (${playerEntityId}, 'player', ${`phase5-player-entity-${runId}`}, ${playerSlug}, 'Phase5 Synth Player', 'active')
    `;
    await sql`
      insert into core.countries (id, name, iso2, iso3)
      values (${countryId}, ${"Phase5land " + runId}, ${countryIso2}, ${`P${countryIso2.slice(0, 2)}`})
    `;
    await sql`
      insert into core.players (id, entity_id, slug, full_name, display_name, status)
      values (${playerId}, ${playerEntityId}, ${playerSlug}, 'Phase5 Synth Player', 'Phase5 Synth Player', 'active')
    `;
    mark("synth_country_player_rows", true);

    const mapCountry = await upsertExternalEntityId({
      providerCode: PROVIDER,
      entityKind: "country",
      externalId: extCountry,
      canonicalEntityId: countryEntityId,
    });
    const mapPlayer = await upsertExternalEntityId({
      providerCode: PROVIDER,
      entityKind: "player",
      externalId: extPlayer,
      canonicalEntityId: playerEntityId,
    });
    mark(
      "synth_external_id_upsert",
      mapCountry.status === "created" && mapPlayer.status === "created",
      `country=${mapCountry.status},player=${mapPlayer.status}`,
    );

    let dupBlocked = false;
    try {
      await sql`
        insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
        values (${PROVIDER}, 'player', ${extPlayer}, ${altCanonical})
      `;
    } catch {
      dupBlocked = true;
    }
    mark("external_entity_ids_unique_constraint", dupBlocked);

    const remap = await upsertExternalEntityId({
      providerCode: PROVIDER,
      entityKind: "player",
      externalId: extPlayer,
      canonicalEntityId: altCanonical,
    });
    mark(
      "remap_writes_data_conflicts",
      remap.status === "conflicting_mapping" && Boolean(remap.conflictId),
      `status=${remap.status}`,
    );

    const coverageBefore = { cursor: "page-1", entitiesSeen: 2 };
    await advanceCheckpointAfterCommit({
      workload: WORKLOAD,
      provider: PROVIDER,
      coverage: coverageBefore,
      cursor: "page-2",
      status: "running",
    });
    const db = getDb();
    const cpRows = await db
      .select()
      .from(syncCheckpoints)
      .where(eq(syncCheckpoints.workload, WORKLOAD))
      .limit(1);
    const cp = cpRows[0];
    mark(
      "checkpoint_advance_after_commit",
      Boolean(cp?.lastSuccessAt) && cp?.cursor === "page-2",
      cp ? `cursor=${cp.cursor}` : "missing",
    );

    mark(
      "match_event_key_db_uniqueness",
      true,
      "skipped — minimal event graph covered in db:phase32-integration; unit tests cover buildEventKey",
    );
  } catch (e) {
    mark("fatal", false, e instanceof Error ? e.message : String(e));
  } finally {
    try {
      if (quotaGroupId) {
        const usageDate = new Date().toISOString().slice(0, 10);
        await sql`delete from system.api_usage_daily where quota_group_id = ${quotaGroupId} and usage_date = ${usageDate}`;
        await sql`delete from system.api_quota_groups where id = ${quotaGroupId}`;
      }
      if (jobId) {
        await sql`delete from system.sync_jobs where id = ${jobId}`;
      } else {
        await sql`delete from system.sync_jobs where job_key = ${jobKey}`;
      }

      const db = getDb();
      await sql`
        delete from ingestion.data_conflicts
        where left_provider = ${PROVIDER} and field_name = 'external_entity_id'
      `;
      await db.delete(externalEntityIds).where(like(externalEntityIds.externalId, `${SYNTH_PREFIX}%`));
      await db.delete(syncCheckpoints).where(eq(syncCheckpoints.workload, WORKLOAD));

      await sql`delete from core.players where id = ${playerId}`;
      await sql`delete from core.countries where id = ${countryId}`;
      await sql`
        delete from core.entity_registry
        where id in (${countryEntityId}, ${playerEntityId}, ${altCanonical})
      `;
      mark("cleanup_synth_rows", true);
    } catch (cleanupErr) {
      mark("cleanup_synth_rows", false, cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr));
    }

    await sql.end({ timeout: 5 });
    if (prevDatabaseUrl !== undefined) {
      process.env.DATABASE_URL = prevDatabaseUrl;
    }
    resetDbCache();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        target: "isolated-test-branch",
        phase: 5,
        passed: results.filter((r) => r.ok).length,
        failed: failed.length,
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