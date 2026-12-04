import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createApiEngine, createMemoryStore, syncCredentialsFromEnv } from "../src/lib/api-management";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { getTestBranchUrls, assertIsolatedTestBranchGate } from "../src/lib/db/test-branch";
import { loadLocalEnv } from "../src/lib/env/load-local";
import {
  assessSyncApply,
  assertSyncApproval,
  assertSyncTestHost,
  buildSyncPlan,
  executeCurrentSeasonSync,
  footballDataSyncFetch,
  readSyncBackupEvidence,
  type StoredScore,
  type SyncMode,
} from "../src/lib/ingestion/current-season-sync";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";

loadLocalEnv();

const MODES = new Set<SyncMode>(["plan", "fixtures", "results", "standings", "all"]);

function arg(name: string) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

function flag(name: string) {
  return process.argv.includes(`--${name}`);
}

const mode = (arg("mode") ?? "plan") as SyncMode;
if (!MODES.has(mode)) {
  console.log(JSON.stringify({ ok: false, blockers: ["mode must be plan, fixtures, results, standings, or all"] }));
  process.exit(2);
}

const apply = flag("apply");
const dryRun = flag("dry-run") || !apply;
const checkpointPath = path.join(process.cwd(), ".tmp", "football-sync", "checkpoint.json");
const completed = existsSync(checkpointPath) && flag("resume")
  ? (JSON.parse(readFileSync(checkpointPath, "utf8")) as { completed?: string[] }).completed ?? []
  : [];

const plan = buildSyncPlan({
  mode,
  now: new Date(),
  competition: arg("competition"),
  from: arg("from"),
  to: arg("to"),
  requestLimit: arg("request-limit") ? Number(arg("request-limit")) : 8,
  completed,
  dryRun,
});

if (!apply) {
  if (flag("preflight")) {
    const evidence = readSyncBackupEvidence(
      JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase65b1-backup-evidence.json"), "utf8")),
      JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase65b1-restore-evidence.json"), "utf8")),
    );
    const branch = assertIsolatedTestBranchGate(process.env);
    const host = branch.ok ? assertSyncTestHost(branch.testDirect) : { ok: false as const, blockers: [branch.code] };
    const credentialSlots = Object.keys(process.env).filter((key) => /^FOOTBALL_DATA_KEY_\d+$/.test(key) && process.env[key]?.trim()).length;
    console.log(JSON.stringify({
      ok: evidence.ok && branch.ok && host.ok && credentialSlots > 0,
      applied: false,
      source: "preflight",
      providerRequest: false,
      databaseWrite: false,
      testHost: branch.ok ? branch.testDirect.hostFingerprint : null,
      testDatabase: branch.ok ? branch.testDirect.databaseName : null,
      distinctFromProduction: branch.ok,
      backup: evidence,
      credentialSlots,
      quota: plan.quota,
      supported: plan.supported,
      unsupported: plan.unsupported,
      requests: plan.requests.map((request) => request.id),
      blockers: [...evidence.blockers, ...host.blockers, ...(credentialSlots > 0 ? [] : ["football_data_credential_missing"])],
    }, null, 2));
    process.exit(evidence.ok && branch.ok && host.ok && credentialSlots > 0 ? 0 : 2);
  }
  console.log(JSON.stringify({ ok: true, applied: false, resumed: completed.length, ...plan }, null, 2));
  process.exit(0);
}

const approval = assertSyncApproval(process.env.OWNER_FOOTBALL_SYNC_APPROVAL);
if (!approval.ok) {
  console.log(JSON.stringify({ ok: false, applied: false, blockers: approval.blockers }));
  process.exit(2);
}
if (arg("target") !== "isolated_test") {
  console.log(JSON.stringify({ ok: false, applied: false, blockers: ["isolated_test_target_required"] }));
  process.exit(2);
}

const fixture = arg("fixture");
if (fixture) {
  const full = path.resolve(fixture);
  if (!full.startsWith(path.resolve(process.cwd()))) {
    console.log(JSON.stringify({ ok: false, applied: false, blockers: ["fixture_outside_workspace"] }));
    process.exit(2);
  }
  const payloads = JSON.parse(readFileSync(full, "utf8")) as Record<string, unknown>;
  const stored = new Map<string, StoredScore>();
  void executeCurrentSeasonSync({
    requests: plan.requests,
    quotaRemaining: plan.requestLimit,
    fetch: async (request) => payloads[request.id] ?? { matches: [] },
    loadStored: async (id) => stored.get(id) ?? null,
    resolveTeam: async (id) => id,
    persist: async (row) => {
      stored.set(row.externalId, { status: row.decision.status, homeFt: row.decision.homeFt, awayFt: row.decision.awayFt });
    },
  }).then((result) => {
    mkdirSync(path.dirname(checkpointPath), { recursive: true });
    writeFileSync(checkpointPath, JSON.stringify({ source: "fixture", completed: [...completed, ...result.completed] }, null, 2));
    console.log(JSON.stringify({ ok: true, applied: false, target: "fixture", source: "fixture", resumed: completed.length, ...result }, null, 2));
  });
} else {
  const evidence = readSyncBackupEvidence(
    JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase65b1-backup-evidence.json"), "utf8")),
    JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase65b1-restore-evidence.json"), "utf8")),
  );
  const branch = assertIsolatedTestBranchGate(process.env);
  const host = branch.ok ? assertSyncTestHost(branch.testDirect) : { ok: false as const, blockers: [branch.code] };
  const credentialSlots = Object.keys(process.env).filter((key) => /^FOOTBALL_DATA_KEY_\d+$/.test(key) && process.env[key]?.trim()).length;
  const assessment = assessSyncApply({
    token: process.env.OWNER_FOOTBALL_SYNC_APPROVAL,
    target: "isolated_test",
    branchOk: branch.ok && host.ok,
    backupRecoverable: evidence.ok,
    quotaAvailable: credentialSlots > 0,
  });
  if (!assessment.ok || plan.requests.length === 0) {
    console.log(JSON.stringify({
      ok: false,
      applied: false,
      source: "provider",
      testHost: branch.ok ? branch.testDirect.hostFingerprint : null,
      backup: evidence.ok ? { sha256: evidence.sha256, database: evidence.database, matches: evidence.matches } : null,
      credentialSlots,
      quota: plan.quota,
      unsupported: plan.unsupported,
      blockers: [...assessment.blockers, ...(!plan.requests.length ? ["unsupported_competition_not_requested"] : [])],
      note: "No provider request was sent and no database was opened.",
    }));
    process.exit(2);
  }
  if (mode === "standings") {
    console.log(JSON.stringify({ ok: false, applied: false, source: "provider", blockers: ["standings_writer_unsupported"], note: "Standings were not marked complete." }));
    process.exit(2);
  }
  const urls = getTestBranchUrls();
  const test = openDatabaseTarget({ kind: "test", pooledUrl: urls.pooled, directUrl: urls.direct, enforceTestIsolation: true });
  const store = createMemoryStore();
  void syncCredentialsFromEnv(store, process.env).then(async () => {
    const client = createFootballDataClient(createApiEngine({
      store,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    }));
    try {
      await test.sql`select 1`;
      const result = await executeCurrentSeasonSync({
        requests: plan.requests,
        quotaRemaining: plan.requestLimit,
        fetch: (request) => footballDataSyncFetch(client, request),
        loadStored: async (externalId) => {
          const rows = await test.sql<Array<{ status: string; home_ft: number | null; away_ft: number | null }>>`
            select m.status, s.home_score_ft as home_ft, s.away_score_ft as away_ft
            from ingestion.external_entity_ids e
            join core.entity_registry er on er.id = e.canonical_entity_id
            join matches.matches m on m.id::text = er.metadata->>'matchId'
            left join matches.match_scores s on s.match_id = m.id
            where e.provider_code = 'football_data' and e.entity_kind = 'match' and e.external_id = ${externalId}
            limit 1`;
          const row = rows[0];
          return row ? { status: row.status, homeFt: row.home_ft, awayFt: row.away_ft } : null;
        },
        resolveTeam: async (externalId) => {
          const rows = await test.sql<Array<{ id: string }>>`
            select t.id::text as id
            from ingestion.external_entity_ids e
            join core.teams t on t.entity_id = e.canonical_entity_id
            where e.provider_code = 'football_data' and e.entity_kind in ('club', 'national_team') and e.external_id = ${externalId}
            limit 1`;
          return rows[0]?.id ?? null;
        },
        persist: async (row) => {
          if (row.decision.action === "insert") return { applied: false, reason: "match_not_stored" };
          const found = await test.sql<Array<{ id: string }>>`
            select m.id::text as id
            from ingestion.external_entity_ids e
            join core.entity_registry er on er.id = e.canonical_entity_id
            join matches.matches m on m.id::text = er.metadata->>'matchId'
            where e.provider_code = 'football_data' and e.entity_kind = 'match' and e.external_id = ${row.externalId}
            limit 1`;
          const matchId = found[0]?.id;
          if (!matchId) return { applied: false, reason: "match_not_stored" };
          await test.sql`
            update matches.matches set status = ${row.decision.status}, updated_at = now()
            where id = ${matchId}::uuid`;
          await test.sql`
            insert into matches.match_scores (match_id, home_score_ft, away_score_ft)
            values (${matchId}::uuid, ${row.decision.homeFt}, ${row.decision.awayFt})
            on conflict (match_id) do update
              set home_score_ft = excluded.home_score_ft,
                  away_score_ft = excluded.away_score_ft,
                  updated_at = now()`;
          return { applied: true, reason: row.decision.reason };
        },
      });
      mkdirSync(path.dirname(checkpointPath), { recursive: true });
      writeFileSync(checkpointPath, JSON.stringify({
        source: "provider",
        completed: [...completed, ...result.completed],
        standingsCompleted: [],
      }, null, 2));
      console.log(JSON.stringify({
        ok: true,
        applied: true,
        target: "isolated_test",
        source: "provider",
        testHost: branch.ok ? branch.testDirect.hostFingerprint : null,
        unsupported: plan.unsupported,
        ...result,
      }, null, 2));
    } finally {
      await test.end();
    }
  });
}
