/**
 * Phase 6.3C.1 — TEST-only multi-row persistence benchmarks (capped for free-tier).
 * Focus: bulkPersistPlayers vs small batchInsertPlayers / per-entity samples.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import {
  createProductionPersistCanonical,
  slugify,
} from "../src/lib/ingestion/persistence/production-writers";
import { batchInsertPlayers } from "../src/lib/ingestion/persistence/batch-player-insert";
import { bulkPersistPlayers } from "../src/lib/ingestion/persistence/bulk-player-persist";
import { deterministicHash } from "../src/lib/ingestion/content-hash";

function synthPlayers(n: number, prefix: string) {
  return Array.from({ length: n }, (_, i) => {
    const name = `${prefix} Player ${String(i).padStart(4, "0")}`;
    return {
      fullName: name,
      displayName: name,
      slug: `${slugify(name)}-${prefix}-${i}`,
      dateOfBirth: `199${i % 10}-0${(i % 9) + 1}-15`,
      primaryPositionCode: ["GK", "DF", "MF", "FW"][i % 4]!,
      providerCode: "manual" as const,
      externalId: `${prefix}-${i}`,
    };
  });
}

function log(msg: string) {
  console.error(`[phase63c1-bench] ${msg}`);
}

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  const tag = `p63c1_${Date.now().toString(36)}`;
  const results: Record<string, unknown> = {
    phase: "6.3c.1",
    target: {
      host: test.identity.hostFingerprint,
      database: test.identity.databaseName,
      distinctFromPrimary:
        test.identity.hostFingerprint !== primary.identity.hostFingerprint,
    },
    tag,
  };

  try {
    const sizesBefore = await test.sql`
      select pg_database_size(current_database())::bigint as bytes
    `;
    const team = await test.sql`
      select id::text from core.teams where team_kind = 'club' order by name limit 1
    `;
    const teamId = team[0] ? String(team[0].id) : null;

    // per-entity n=10
    {
      log("per-entity n=10 start");
      const rows = synthPlayers(10, `${tag}_pe`);
      const t0 = performance.now();
      let inserted = 0;
      await withExplicitDb(test.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({
          sql: test.sql,
        });
        for (const r of rows) {
          const res = await persistCanonical({
            entityKind: "player",
            merged: r,
            contentHash: deterministicHash(r),
            action: "insert",
            providerCode: "manual",
            externalId: r.externalId,
          });
          if (res.ok && res.action === "insert") inserted += 1;
        }
      });
      const ms = performance.now() - t0;
      results.perEntity_n10 = {
        inserted,
        elapsedMs: Number(ms.toFixed(2)),
        playersPerSec: Number((inserted / (ms / 1000)).toFixed(3)),
        approxSqlPerPlayer: "5-8 Neon HTTP round trips",
      };
      log(`per-entity done ${results.perEntity_n10}`);
    }

    // batchInsertPlayers n=100 only (known single-row-in-TX path)
    {
      log("batchInsertPlayers n=100 start");
      const rows = synthPlayers(100, `${tag}_bi100`);
      const t0 = performance.now();
      const batch = await batchInsertPlayers({ sql: test.sql, rows });
      const ms = performance.now() - t0;
      results.batchInsertPlayers_n100 = {
        insertedPlayers: batch.insertedPlayers,
        unchanged: batch.unchanged,
        failed: batch.failed,
        roundTripsEstimate: batch.roundTripsEstimate,
        wallMs: Number(ms.toFixed(2)),
        playersPerSec: Number((batch.insertedPlayers / (ms / 1000)).toFixed(3)),
        path: "single-row-loop-inside-one-tx",
      };
      log(`batchInsertPlayers done ${JSON.stringify(results.batchInsertPlayers_n100)}`);
    }

    // bulk multi-row n=100, 500
    for (const n of [100, 500]) {
      log(`bulkPersistPlayers n=${n} start`);
      const rows = synthPlayers(n, `${tag}_bu${n}`).map((r) => ({
        ...r,
        teamId,
        membershipStartDate: teamId ? "2026-12-02" : null,
        shirtNumber: null as number | null,
      }));
      const t0 = performance.now();
      const bulk = await bulkPersistPlayers({
        sql: test.sql,
        rows,
        chunkSize: 100,
      });
      const ms = performance.now() - t0;
      log(`bulk n=${n} insert done in ${ms.toFixed(0)}ms`);

      const t1 = performance.now();
      const replay = await bulkPersistPlayers({
        sql: test.sql,
        rows,
        chunkSize: 100,
      });
      const replayMs = performance.now() - t1;

      results[`bulkPersistPlayers_n${n}`] = {
        insertedPlayers: bulk.insertedPlayers,
        unchangedPlayers: bulk.unchangedPlayers,
        failed: bulk.failed,
        sqlRoundTrips: bulk.sqlRoundTrips,
        batchSizes: bulk.batchSizes,
        deferredCount: bulk.deferred.length,
        wallMs: Number(ms.toFixed(2)),
        playersPerSec: Number((bulk.insertedPlayers / (ms / 1000)).toFixed(3)),
        ingestionRecordsPerSec: Number(
          (
            (bulk.insertedPlayers +
              bulk.insertedPositions +
              bulk.insertedMemberships +
              bulk.insertedMappings +
              bulk.insertedProvenance) /
            (ms / 1000)
          ).toFixed(3),
        ),
        path: "multi-row-unnest",
        targetPlayersPerSec: 5,
        metTarget: bulk.insertedPlayers / (ms / 1000) >= 5,
        replay: {
          unchangedPlayers: replay.unchangedPlayers,
          insertedPlayers: replay.insertedPlayers,
          wallMs: Number(replayMs.toFixed(2)),
          sqlRoundTrips: replay.sqlRoundTrips,
        },
      };
      log(`bulk n=${n} complete`);
    }

    // Rollback
    {
      log("rollback probe start");
      const beforeAll = await test.sql`
        select count(*)::int as n from core.players where slug like ${`%${tag}_rb%`}
      `;
      const rows = synthPlayers(10, `${tag}_rb`).map((r) => ({
        ...r,
        teamId: "00000000-0000-0000-0000-000000000000",
        membershipStartDate: "2026-12-02",
      }));
      const bulk = await bulkPersistPlayers({ sql: test.sql, rows, chunkSize: 50 });
      const afterAll = await test.sql`
        select count(*)::int as n from core.players where slug like ${`%${tag}_rb%`}
      `;
      results.rollback = {
        before: Number(beforeAll[0]?.n ?? 0),
        after: Number(afterAll[0]?.n ?? 0),
        insertedPlayers: bulk.insertedPlayers,
        failed: bulk.failed,
        deferredHead: bulk.deferred.slice(0, 2),
        rolledBack:
          Number(afterAll[0]?.n ?? 0) === Number(beforeAll[0]?.n ?? 0),
      };
      log(`rollback done ${JSON.stringify(results.rollback)}`);
    }

    const sizesAfter = await test.sql`
      select pg_database_size(current_database())::bigint as bytes
    `;
    results.storage = {
      beforeBytes: Number(sizesBefore[0]?.bytes ?? 0),
      afterBytes: Number(sizesAfter[0]?.bytes ?? 0),
      growthBytes:
        Number(sizesAfter[0]?.bytes ?? 0) - Number(sizesBefore[0]?.bytes ?? 0),
    };
    results.phase63aReference = {
      batchInsertPlayers_n100: "~0.85 players/s (prior TEST benchmark)",
      note: "Compared against this run's measured values",
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase63c1-db-benchmark.json"),
      JSON.stringify(results, null, 2),
    );
    console.log(JSON.stringify({ ok: true, summary: results }, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
