/**
 * Phase 6.2 — PostgreSQL throughput benchmark on isolated TEST only.
 * Measures real DB round-trips for club+profile persistence (not in-memory).
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { getTestBranchUrls } from "../src/lib/db/test-branch";
import {
  createPersistSessionCache,
  createProductionPersistCanonical,
  warmRegistryCache,
  slugify,
} from "../src/lib/ingestion/persistence/production-writers";
import { batchInsertClubsWithProfiles } from "../src/lib/ingestion/persistence/batch-club-insert";

async function main() {
  const urls = getTestBranchUrls();
  const test = openDatabaseTarget({
    kind: "test",
    pooledUrl: urls.pooled,
    directUrl: urls.direct,
    enforceTestIsolation: true,
  });

  const runId = crypto.randomUUID().slice(0, 8);
  const batchSize = 20;
  const cache = createPersistSessionCache();
  const { persistCanonical } = createProductionPersistCanonical({
    sql: test.sql,
    cache,
  });

  // Wire getDb() to TEST for repository calls used by writers (explicit URL).
  process.env.DATABASE_URL = urls.pooled;
  process.env.DATABASE_DIRECT_URL = urls.direct;
  const { resetDbCache } = await import("../src/lib/db/client");
  const { resetServerEnvCache } = await import("../src/lib/env");
  resetServerEnvCache();
  resetDbCache();

  const keys = Array.from({ length: batchSize }, (_, i) => {
    const slug = `p62-bench-${runId}-${i}`;
    return { slug, canonicalKey: `club:${slug}`, name: `P62 Bench ${runId} ${i}` };
  });

  try {
    const warmStart = performance.now();
    const warmed = await warmRegistryCache(
      cache,
      keys.map((k) => k.canonicalKey),
    );
    const warmMs = performance.now() - warmStart;

    const t0 = performance.now();
    let okCount = 0;
    for (const k of keys) {
      const stadium = await persistCanonical({
        entityKind: "stadium",
        contentHash: `stad-${k.slug}`,
        action: "insert",
        merged: {
          name: `Stadium ${k.name}`,
          slug: slugify(`stadium-${k.slug}`),
          countryIso2: "GB",
        },
      });
      const club = await persistCanonical({
        entityKind: "club",
        contentHash: `club-${k.slug}`,
        action: "insert",
        merged: {
          name: k.name,
          slug: k.slug,
          teamKind: "club",
          websiteUrl: `https://example.test/${k.slug}`,
          venueStadiumId: stadium.ok ? stadium.domainId : null,
          countryIso2: "GB",
        },
      });
      if (club.ok) okCount += 1;
    }
    const elapsedMs = performance.now() - t0;
    const recordsPerSec = elapsedMs > 0 ? (okCount / (elapsedMs / 1000)) : 0;

    // Idempotent reprocess
    const t1 = performance.now();
    let unchanged = 0;
    for (const k of keys) {
      const club = await persistCanonical({
        entityKind: "club",
        contentHash: `club-${k.slug}`,
        action: "update",
        merged: {
          name: k.name,
          slug: k.slug,
          teamKind: "club",
          websiteUrl: `https://example.test/${k.slug}`,
          countryIso2: "GB",
        },
      });
      if (club.ok && club.action === "unchanged") unchanged += 1;
    }
    const replayMs = performance.now() - t1;

    const batchRunId = crypto.randomUUID().slice(0, 8);
    const batchRows = Array.from({ length: batchSize }, (_, i) => ({
      name: `P62 Batch ${batchRunId} ${i}`,
      slug: `p62-batch-${batchRunId}-${i}`,
      websiteUrl: `https://example.test/batch-${i}`,
    }));
    const batchResult = await batchInsertClubsWithProfiles({
      sql: test.sql,
      rows: batchRows,
    });
    const batchPerSec =
      batchResult.elapsedMs > 0
        ? batchResult.insertedTeams / (batchResult.elapsedMs / 1000)
        : 0;

    const report = {
      ok: true,
      target: {
        kind: "test",
        host: test.identity.hostFingerprint,
        database: test.identity.databaseName,
      },
      batchSize,
      perEntityWriter: {
        clubsPersisted: okCount,
        registryWarmHits: warmed,
        registryWarmMs: Number(warmMs.toFixed(2)),
        insertElapsedMs: Number(elapsedMs.toFixed(2)),
        clubsPerSecond: Number(recordsPerSec.toFixed(3)),
        replayUnchanged: unchanged,
        replayElapsedMs: Number(replayMs.toFixed(2)),
      },
      transactionalBatchWriter: {
        insertedTeams: batchResult.insertedTeams,
        insertedProfiles: batchResult.insertedProfiles,
        elapsedMs: Number(batchResult.elapsedMs.toFixed(2)),
        clubsPerSecond: Number(batchPerSec.toFixed(3)),
      },
      note: "Throughput measured against live TEST Neon Postgres (not in-memory)",
      phase61BaselineRecordsPerSecond: 0.35,
      improvementHint:
        batchPerSec > 0.35
          ? `batch path ~${(batchPerSec / 0.35).toFixed(1)}x vs Phase 6.1 ~0.35 rps`
          : "batch path still constrained by Neon latency",
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase62-db-benchmark.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    // Cleanup synthetic rows
    await test.sql`delete from core.club_profiles where team_id in (select id from core.teams where slug like ${`p62-bench-${runId}-%`} or slug like ${`p62-batch-%`})`;
    await test.sql`delete from core.teams where slug like ${`p62-bench-${runId}-%`} or slug like ${`p62-batch-%`}`;
    await test.sql`delete from core.stadiums where slug like ${`stadium-p62-bench-${runId}-%`}`;
    await test.sql`delete from core.entity_registry where slug like ${`p62-bench-${runId}-%`} or slug like ${`stadium-p62-bench-${runId}-%`} or slug like ${`p62-batch-%`}`;
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
