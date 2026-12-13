import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type postgres from "postgres";
import { createSqlStore } from "../src/lib/api-management";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { assertIsolatedTestBranchGate, getTestBranchUrls } from "../src/lib/db/test-branch";
import { openNeonWebsocketSql } from "../src/lib/db/neon-websocket-sql";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { buildSyncPlan } from "../src/lib/ingestion/current-season-sync";
import { persistResolvedFixture } from "../src/lib/ingestion/persistence/resolved-fixture";
import { collectOneMappedFixtureEvents } from "../src/lib/workers/bounded-events";
import { classifyCollectionWorkload } from "../src/lib/workers/workload-plan";
import { workerTick } from "../src/lib/workers/collection-cycle";
import { enqueueWorkload, runCollectionCycle } from "../src/lib/workers/run-cycle";

loadLocalEnv();

const FIXTURE = "1035037";
const KNOWN = ["events_lineups_statistics", "data_quality", "media_discovery", "transfers", "news", "current_results", "official_standings"];

function arg(name: string) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

function loadPayload(name: string) {
  const file = path.join(".tmp", "football-sync", "responses", "sprint", name);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")).payload as unknown;
}

function handlers(sql: postgres.Sql, store: ReturnType<typeof createSqlStore>, allowHttp: boolean) {
  return Object.fromEntries(KNOWN.map((workload) => [workload, async () => {
    if (workload === "events_lineups_statistics" && allowHttp) {
      return { checkpoint: await collectOneMappedFixtureEvents(sql, store, { details: true }) };
    }
    if (workload !== "events_lineups_statistics") {
      const mode = workload === "official_standings" ? "standings" as const : workload === "current_results" ? "results" as const : null;
      const requestId = mode ? buildSyncPlan({ mode, now: new Date(), requestLimit: 1, dryRun: true }).requests[0]?.id ?? null : null;
      const mediaRequests = workload === "media_discovery"
        ? ((JSON.parse(readFileSync("docs/ops/phase16a6-media-pass.json", "utf8")) as { requests?: number }).requests ?? 100)
        : 100;
      const decision = classifyCollectionWorkload(workload, { requestId, mediaRequests });
      if (workload === "data_quality") {
        const [row] = await sql<{ n: number }[]>`
          select count(*)::int as n from (
            select match_id, event_key from matches.match_events group by 1, 2 having count(*) > 1
          ) d`;
        return { checkpoint: { ...decision, duplicateKeys: row?.n ?? 0 } };
      }
      return { checkpoint: { ...decision, productionWrites: false } };
    }
    const eventsPayload = loadPayload(`af-events-${FIXTURE}.json`);
    const statisticsPayload = loadPayload(`af-statistics-${FIXTURE}.json`);
    const lineupsPayload = loadPayload(`af-lineups-${FIXTURE}.json`);
    const playersPayload = loadPayload(`af-players-${FIXTURE}.json`);
    if (!eventsPayload || !statisticsPayload || !lineupsPayload || !playersPayload) {
      return { checkpoint: { providerRequests: 0, imported: false, reason: "no_retained_payload" } };
    }
    const result = await persistResolvedFixture(sql, {
      fixtureExternalId: FIXTURE,
      eventsPayload,
      statisticsPayload,
      lineupsPayload,
      playersPayload,
    });
    return { checkpoint: { providerRequests: 0, ...result } };
  }]));
}

async function runOnce(sql: postgres.Sql, workload: string | null, allowHttp: boolean, workloads?: string[]) {
  const store = createSqlStore(sql);
  if (workload) {
    if (!KNOWN.includes(workload)) throw new Error("unknown_workload");
    await enqueueWorkload(store, workload, `${workload}:retained:${FIXTURE}`);
  }
  let shuttingDown = false;
  process.on("SIGINT", () => {
    shuttingDown = true;
  });
  return runCollectionCycle({
    store,
    owner: `collection-worker:${process.pid}`,
    nowMs: Date.now(),
    quotaOk: true,
    storageOk: true,
    shuttingDown,
    workloads: workload ? [workload] : workloads,
    handlers: handlers(sql, store, allowHttp),
  });
}

async function main() {
  const target = arg("target");
  const once = process.argv.includes("--once");
  const workload = arg("workload");
  const decision = workerTick({ target, once, activationToken: process.env.OWNER_COLLECTION_WORKER_APPROVAL ?? null });
  if (!decision.ok || (decision.reason !== "isolated_test_ready" && decision.reason !== "production_ready")) {
    console.log(JSON.stringify({ ...decision, providerRequests: 0 }));
    process.exit(decision.ok ? 0 : 2);
  }
  if (decision.reason === "production_ready") {
    const pooled = process.env.DATABASE_URL?.trim();
    const direct = process.env.DATABASE_DIRECT_URL?.trim();
    if (!pooled || !direct) process.exit(2);
    const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
    try {
      const host = primary.identity.hostFingerprint.replace("-pooler", "");
      if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
      const steps = [];
      for (let index = 0; index < 3; index += 1) {
        const step = await runOnce(primary.sql, workload, true, workload ? undefined : ["current_results", "official_standings", "data_quality"]);
        steps.push(step);
        if (!step.executed) break;
      }
      const providerRequests = steps.reduce((sum, step) => sum + Number(step.providerRequests ?? 0), 0);
      console.log(JSON.stringify({ ok: true, providerRequests, steps, database: "neondb" }));
    } finally {
      await primary.end();
    }
    return;
  }
  const gate = assertIsolatedTestBranchGate(process.env);
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, executed: false, reason: gate.code, providerRequests: 0 }));
    process.exit(2);
  }
  const urls = getTestBranchUrls();
  const sql = openNeonWebsocketSql(urls.pooled);
  try {
    const result = await runOnce(sql, workload, false);
    console.log(JSON.stringify({ ...result, providerRequests: 0, productionWrites: false, database: gate.testDirect.databaseName }));
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "worker_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
