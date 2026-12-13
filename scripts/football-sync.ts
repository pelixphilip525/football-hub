import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createApiEngine, createMemoryStore, createSqlStore, syncCredentialsFromEnv } from "../src/lib/api-management";
import { assertProductionQuotaReady } from "../src/lib/api-management/durable-quota";
import { openNeonWebsocketSql } from "../src/lib/db/neon-websocket-sql";
import { getTestBranchUrls, assertIsolatedTestBranchGate, parseEndpointIdentity } from "../src/lib/db/test-branch";
import { loadLocalEnv } from "../src/lib/env/load-local";
import {
  assessSyncApply,
  assertSyncApproval,
  assertSyncProductionApproval,
  assertSyncProductionHost,
  assertSyncTestHost,
  buildRetainedSyncResponse,
  buildSyncPlan,
  ensureCompetitionSeason,
  executeCurrentSeasonSync,
  footballDataSyncFetch,
  CURRENT_SEASON_COMPETITIONS,
  assessFreshCapacity,
  persistOfficialStandings,
  POST_MIGRATION_BACKUP,
  PRODUCTION_NEW_MATCH_LIMIT,
  readPostMigrationRecovery,
  resolveSyncTeam,
  syncCheckpointFile,
  verifyRetainedSyncResponse,
  type StoredScore,
  type SyncMode,
} from "../src/lib/ingestion/current-season-sync";
import { bulkPersistMatches } from "../src/lib/ingestion/persistence/bulk-match-persist";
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
const target = arg("target");
const checkpointPath = path.join(process.cwd(), ".tmp", "football-sync", syncCheckpointFile(target));
const completed = existsSync(checkpointPath) && flag("resume")
  ? (JSON.parse(readFileSync(checkpointPath, "utf8")) as { completed?: string[] }).completed ?? []
  : [];

const plan = buildSyncPlan({
  mode,
  now: new Date(),
  competition: arg("competition"),
  from: arg("from"),
  to: arg("to"),
  requestLimit: Math.min(arg("request-limit") ? Number(arg("request-limit")) : 8, 30),
  completed,
  dryRun,
});

if (!apply) {
  if (flag("verify") && target === "production") {
    void (async () => {
      const direct = process.env.DATABASE_DIRECT_URL?.trim();
      const identity = direct ? parseEndpointIdentity(direct) : null;
      const host = identity ? assertSyncProductionHost(identity) : { ok: false as const, blockers: ["production_host_not_verified"] };
      if (!direct || !host.ok) {
        console.log(JSON.stringify({ ok: false, providerRequest: false, databaseWrite: false, blockers: host.blockers }));
        process.exit(2);
      }
      const sql = openNeonWebsocketSql(direct);
      try {
        const [size] = await sql<{ bytes: string }[]>`select pg_database_size(current_database())::text as bytes`;
        const [counts] = await sql<{ matches: number; clubs: number; national_teams: number; players: number; coaches: number; administrators: number }[]>`
          select
            (select count(*)::int from matches.matches) as matches,
            (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
            (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false) as national_teams,
            (select count(*)::int from core.players) as players,
            (select count(*)::int from core.coaches) as coaches,
            (select jsonb_array_length(value_json->'ids') from system.infrastructure_meta where key = 'auth.admin_supabase_user_ids') as administrators`;
        const newClubs = await sql<{ name: string; slug: string }[]>`
          select name, slug from core.teams
          where team_kind = 'club' and created_at >= '2026-12-12 13:00:00+00'
          order by name`;
        const inserted = await sql<{ slug: string; matches: number }[]>`
          select c.slug, count(*)::int as matches
          from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where m.created_at >= '2026-12-12 13:00:00+00'
          group by c.slug
          order by c.slug`;
        const official = await sql<{ slug: string; name: string; rows: number; fetched_at: string | null }[]>`
          select c.slug, st.name, count(r.id)::int as rows, max(p.fetched_at)::text as fetched_at
          from statistics.standings st
          join statistics.standing_rows r on r.standings_id = st.id
          join core.competition_seasons cs on cs.id = st.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          left join ingestion.source_provenance p on p.record_kind = 'standings' and p.record_id = st.id::text and p.provider_code = 'football_data'
          where st.name like 'Official%'
          group by c.slug, st.name
          order by c.slug, st.name`;
        const [dupes] = await sql<{ match_ids: number; team_ids: number }[]>`
          select
            (select count(*)::int from (
              select external_id from ingestion.external_entity_ids
              where provider_code = 'football_data' and entity_kind = 'match'
              group by external_id having count(*) > 1
            ) d) as match_ids,
            (select count(*)::int from (
              select external_id, entity_kind from ingestion.external_entity_ids
              where provider_code = 'football_data' and entity_kind in ('club', 'national_team')
              group by external_id, entity_kind having count(*) > 1
            ) d) as team_ids`;
        const kept = await sql<{ id: string }[]>`
          select id::text as id from (
            select id from core.teams where id = 'a2548010-33ae-462c-8b5f-a7b9404bb911'::uuid
            union all select id from matches.matches where id = 'fbd18876-5f4d-44d3-a226-b089b9af3915'::uuid
          ) kept`;
        console.log(JSON.stringify({
          ok: true,
          providerRequest: false,
          databaseWrite: false,
          productionHost: identity?.hostFingerprint ?? null,
          databaseBytes: Number(size?.bytes ?? 0),
          counts,
          newClubs,
          insertedSinceSync: inserted,
          officialStandings: official,
          duplicateExternalIds: dupes,
          representativeIdsFound: kept.length,
          blockers: [],
        }, null, 2));
        process.exit(0);
      } finally {
        await sql.end();
      }
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") : "verify failed";
      console.log(JSON.stringify({ ok: false, providerRequest: false, databaseWrite: false, blockers: [message] }));
      process.exit(1);
    });
  } else if (flag("preflight")) {
    if (target === "production") {
      void (async () => {
        const evidence = readPostMigrationRecovery(
          JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase16a3-backup-evidence.json"), "utf8")),
          JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase16a3-clean-restore-evidence.json"), "utf8")),
        );
        const direct = process.env.DATABASE_DIRECT_URL?.trim();
        const pooled = process.env.DATABASE_URL?.trim();
        const testDirect = process.env.TEST_DATABASE_DIRECT_URL?.trim();
        const identity = direct ? parseEndpointIdentity(direct) : null;
        const pooledIdentity = pooled ? parseEndpointIdentity(pooled) : null;
        const testIdentity = testDirect ? parseEndpointIdentity(testDirect) : null;
        const host = identity ? assertSyncProductionHost(identity) : { ok: false as const, blockers: ["production_host_not_verified"] };
        const testHost = testIdentity ? assertSyncTestHost(testIdentity) : { ok: false as const, blockers: ["isolated_test_host_not_verified"] };
        const sameHost = identity && pooledIdentity
          ? identity.hostFingerprint.replace("-pooler", "") === pooledIdentity.hostFingerprint.replace("-pooler", "")
          : false;
        const distinct = identity && testIdentity
          ? identity.hostFingerprint.replace("-pooler", "") !== testIdentity.hostFingerprint.replace("-pooler", "")
          : false;
        const credentialSlots = Object.keys(process.env).filter((key) => /^FOOTBALL_DATA_KEY_\d+$/.test(key) && process.env[key]?.trim()).length;
        const capacityPath = path.join(process.cwd(), "docs/ops/football-sync-capacity.json");
        const capacity = existsSync(capacityPath) ? JSON.parse(readFileSync(capacityPath, "utf8")) as { planLimitBytes?: number } : null;
        let databaseBytes: number | null = null;
        let migrationCount: number | null = null;
        const hashes: string[] = [];
        if (direct && host.ok) {
          const sql = openNeonWebsocketSql(direct);
          try {
            const [size] = await sql<{ bytes: string; migrations: number }[]>`
              select pg_database_size(current_database())::text as bytes,
                (select count(*)::int from drizzle.__drizzle_migrations) as migrations`;
            databaseBytes = Number(size?.bytes ?? 0);
            migrationCount = size?.migrations ?? null;
            const rows = await sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
            hashes.push(...rows.map((row) => row.hash));
          } finally {
            await sql.end();
          }
        }
        const fresh = databaseBytes != null && capacity?.planLimitBytes
          ? assessFreshCapacity({ planLimitBytes: capacity.planLimitBytes, databaseBytes })
          : { ok: false as const, blockers: ["capacity_not_measured"], projected: null };
        const hashMatch = JSON.stringify(hashes) === JSON.stringify(POST_MIGRATION_BACKUP.hashes);
        const blockers = [
          ...evidence.blockers,
          ...host.blockers,
          ...testHost.blockers,
          ...(sameHost ? [] : ["production_pooled_direct_mismatch"]),
          ...(distinct ? [] : ["production_matches_test_host"]),
          ...(credentialSlots > 0 ? [] : ["football_data_credential_missing"]),
          ...fresh.blockers,
          ...(hashMatch ? [] : ["live_migration_hash_mismatch"]),
        ];
        console.log(JSON.stringify({
          ok: blockers.length === 0,
          applied: false,
          source: "preflight",
          target: "production",
          providerRequest: false,
          databaseWrite: false,
          productionHost: identity?.hostFingerprint ?? null,
          productionDatabase: identity?.databaseName ?? null,
          testHost: testIdentity?.hostFingerprint ?? null,
          distinctFromTest: distinct,
          backupRecoverable: evidence.backupRecoverable,
          databaseBytes,
          migrationCount,
          capacityProjected: fresh.projected,
          credentialSlots,
          activeCompetitions: plan.supported.map((item) => item.fdCode),
          skipped: plan.unsupported.map((item) => item.name),
          blockers,
        }, null, 2));
        process.exit(blockers.length === 0 ? 0 : 2);
      })().catch((error: unknown) => {
        const message = error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") : "preflight failed";
        console.log(JSON.stringify({ ok: false, providerRequest: false, databaseWrite: false, blockers: [message] }));
        process.exit(1);
      });
    } else {
    const evidence = readPostMigrationRecovery(
      JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase16a3-backup-evidence.json"), "utf8")),
      JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase16a3-clean-restore-evidence.json"), "utf8")),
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
  } else {
    console.log(JSON.stringify({ ok: true, applied: false, resumed: completed.length, ...plan }, null, 2));
    process.exit(0);
  }
}

if (apply) {
const production = target === "production";
const approval = production
  ? assertSyncProductionApproval(process.env.OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL)
  : assertSyncApproval(process.env.OWNER_FOOTBALL_SYNC_APPROVAL);
if (!approval.ok) {
  console.log(JSON.stringify({ ok: false, applied: false, blockers: approval.blockers }));
  process.exit(2);
}
if (!production && target !== "isolated_test") {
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
    resolveTeam: async (id) => ({ id, reason: "mapped" }),
    persist: async (row) => {
      stored.set(row.externalId, { status: row.decision.status, homeFt: row.decision.homeFt, awayFt: row.decision.awayFt });
    },
  }).then((result) => {
    mkdirSync(path.dirname(checkpointPath), { recursive: true });
    writeFileSync(checkpointPath, JSON.stringify({ source: "fixture", completed: [...completed, ...result.completed] }, null, 2));
    console.log(JSON.stringify({ ok: true, applied: false, target: "fixture", source: "fixture", resumed: completed.length, ...result }, null, 2));
  });
} else {
  const evidence = readPostMigrationRecovery(
    JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase16a3-backup-evidence.json"), "utf8")),
    JSON.parse(readFileSync(path.join(process.cwd(), "docs/ops/phase16a3-clean-restore-evidence.json"), "utf8")),
  );
  const branch = production ? null : assertIsolatedTestBranchGate(process.env);
  const testHost = branch?.ok ? assertSyncTestHost(branch.testDirect) : { ok: false as const, blockers: [branch?.ok === false ? branch.code : "isolated_test_branch_not_verified"] };
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  const pooled = process.env.DATABASE_URL?.trim();
  const productionIdentity = production && direct ? parseEndpointIdentity(direct) : null;
  const productionHost = productionIdentity ? assertSyncProductionHost(productionIdentity) : { ok: false as const, blockers: ["production_host_not_verified"] };
  const capacityPath = path.join(process.cwd(), "docs/ops/football-sync-capacity.json");
  const capacity = existsSync(capacityPath) ? JSON.parse(readFileSync(capacityPath, "utf8")) as { accepted?: boolean; consoleFresh?: boolean } : null;
  const credentialSlots = Object.keys(process.env).filter((key) => /^FOOTBALL_DATA_KEY_\d+$/.test(key) && process.env[key]?.trim()).length;
  const assessment = assessSyncApply({
    token: production ? process.env.OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL : process.env.OWNER_FOOTBALL_SYNC_APPROVAL,
    target: production ? "production" : "isolated_test",
    branchOk: production ? productionHost.ok : Boolean(branch?.ok && testHost.ok),
    backupRecoverable: evidence.ok,
    quotaAvailable: credentialSlots > 0,
    capacityAccepted: production ? capacity?.accepted === true && capacity?.consoleFresh === true : true,
  });
  if (!assessment.ok || plan.requests.length === 0) {
    console.log(JSON.stringify({
      ok: false,
      applied: false,
      source: "provider",
      target: production ? "production" : "isolated_test",
      testHost: branch?.ok ? branch.testDirect.hostFingerprint : null,
      productionHost: productionIdentity?.hostFingerprint ?? null,
      backup: evidence.ok ? { sha256: evidence.sha256, database: evidence.database, matches: evidence.matches } : null,
      credentialSlots,
      quota: plan.quota,
      unsupported: plan.unsupported,
      blockers: [...assessment.blockers, ...(!plan.requests.length ? ["unsupported_competition_not_requested"] : [])],
      note: "No provider request was sent and no database was opened.",
    }));
    process.exit(2);
  }
  if (production) {
    const pooledIdentity = pooled ? parseEndpointIdentity(pooled) : null;
    const sameHost = pooledIdentity && productionIdentity
      ? pooledIdentity.hostFingerprint.replace("-pooler", "") === productionIdentity.hostFingerprint.replace("-pooler", "")
      : false;
    if (!sameHost || !pooled) {
      console.log(JSON.stringify({ ok: false, applied: false, blockers: ["production_pooled_direct_mismatch"], note: "No provider request was sent and no database was opened." }));
      process.exit(2);
    }
  }
  if (flag("replay")) {
    const missing = plan.requests.filter((request) => !existsSync(path.join(process.cwd(), ".tmp", "football-sync", "responses", production ? "production" : "isolated_test", `${request.id.replace(/:/g, "_")}.json`)));
    if (missing.length) {
      console.log(JSON.stringify({ ok: false, applied: false, blockers: ["retained_response_missing"], requests: missing.map((request) => request.id), note: "No provider request was sent and no database was opened." }));
      process.exit(2);
    }
  }
  const urls = production ? null : getTestBranchUrls();
  const test = openNeonWebsocketSql(production ? pooled! : urls!.pooled);
  const store = production ? createSqlStore(test) : createMemoryStore();
  void (async () => {
    if (production) {
      const ready = await assertProductionQuotaReady(store);
      if (!ready.ok) {
        console.log(JSON.stringify({ ok: false, applied: false, blockers: [ready.reason], note: "No provider request was sent." }));
        await test.end();
        process.exit(2);
      }
    } else {
      await syncCredentialsFromEnv(store, process.env);
    }
    const client = createFootballDataClient(createApiEngine({
      store,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    }));
    try {
      let requestsSent = 0;
      const result = await executeCurrentSeasonSync({
        requests: plan.requests,
        quotaRemaining: plan.requestLimit,
        maxInserts: production ? PRODUCTION_NEW_MATCH_LIMIT : undefined,
        fetch: async (request) => {
          if (flag("replay")) {
            const file = path.join(process.cwd(), ".tmp", "football-sync", "responses", production ? "production" : "isolated_test", `${request.id.replace(/:/g, "_")}.json`);
            const verified = verifyRetainedSyncResponse(JSON.parse(readFileSync(file, "utf8")));
            if (!verified.ok || verified.requestId !== request.id) throw new Error(verified.ok ? "retained_request_mismatch" : verified.reason);
            return verified.payload;
          }
          if (requestsSent > 0) await new Promise((resolve) => setTimeout(resolve, 6500));
          requestsSent += 1;
          const payload = await footballDataSyncFetch(client, request);
          await test`
            update system.api_credential_refs
            set last_success_at = now(), updated_at = now()
            where provider_code = 'football_data' and is_enabled = true
              and secret_env_var = (
                select secret_env_var from system.api_credential_refs
                where provider_code = 'football_data' and is_enabled = true
                order by secret_env_var
                limit 1
              )`;
          const retained = buildRetainedSyncResponse({ requestId: request.id, provider: "football_data", retrievedAt: new Date().toISOString(), payload });
          const dir = path.join(process.cwd(), ".tmp", "football-sync", "responses", production ? "production" : "isolated_test");
          mkdirSync(dir, { recursive: true });
          writeFileSync(path.join(dir, `${request.id.replace(/:/g, "_")}.json`), JSON.stringify(retained));
          return payload;
        },
        loadStored: async (externalId) => {
          const rows = await test<Array<{ status: string; home_ft: number | null; away_ft: number | null }>>`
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
        resolveTeam: (externalId, hint) => resolveSyncTeam(test, externalId, hint),
        persist: async (row) => {
          const spec = CURRENT_SEASON_COMPETITIONS.find((item) => item.fdCode === row.fdCode);
          if (!spec?.fdCode || row.seasonYear == null) return { applied: false, reason: "competition_unresolved" };
          const season = await ensureCompetitionSeason(test, {
            slug: spec.slug,
            seasonYear: row.seasonYear,
            seasonStyle: spec.seasonStyle,
            fdCode: spec.fdCode,
          });
          if (season.id === null) return { applied: false, reason: season.reason };
          const result = await bulkPersistMatches({
            sql: test,
            phaseLabel: "current-season-sync",
            rows: [{
              competitionSeasonId: season.id,
              homeTeamId: row.homeTeamId,
              awayTeamId: row.awayTeamId,
              status: row.decision.status,
              kickoffAt: row.kickoffAt,
              kickoffPrecision: row.kickoffAt ? "exact" : "unknown",
              homeScoreFt: row.decision.homeFt,
              awayScoreFt: row.decision.awayFt,
              providerCode: "football_data",
              externalId: row.externalId,
            }],
          });
          const reason = result.deferred[0]?.reason;
          if (reason) return { applied: false, reason };
          if (result.failed > 0 && result.inserted === 0 && result.updated === 0 && result.unchanged === 0) {
            return { applied: false, reason: "persist_failed" };
          }
          return { applied: true, reason: row.decision.reason };
        },
        persistStandings: async (request, payload) => {
          const spec = CURRENT_SEASON_COMPETITIONS.find((item) => item.fdCode === request.fdCode);
          const year = typeof request.query.season === "number" ? request.query.season : null;
          if (!spec?.fdCode || year == null) return { applied: false, reason: "competition_unresolved" };
          const season = await ensureCompetitionSeason(test, {
            slug: spec.slug,
            seasonYear: year,
            seasonStyle: spec.seasonStyle,
            fdCode: spec.fdCode,
          });
          if (season.id === null) return { applied: false, reason: season.reason };
          return persistOfficialStandings(test, {
            competitionSeasonId: season.id,
            payload,
            resolveTeamId: async (externalId) => {
              const found = await resolveSyncTeam(test, externalId);
              return found.id;
            },
          });
        },
      });
      mkdirSync(path.dirname(checkpointPath), { recursive: true });
      writeFileSync(checkpointPath, JSON.stringify({
        source: flag("replay") ? "retained_response" : "provider",
        completed: [...completed, ...result.completed],
        standingsCompleted: [],
      }, null, 2));
      console.log(JSON.stringify({
        ok: true,
        applied: true,
        target: production ? "production" : "isolated_test",
        source: flag("replay") ? "retained_response" : "provider",
        testHost: branch?.ok ? branch.testDirect.hostFingerprint : null,
        productionHost: productionIdentity?.hostFingerprint ?? null,
        unsupported: plan.unsupported,
        ...result,
      }, null, 2));
    } finally {
      await test.end();
    }
  })();
}
}
