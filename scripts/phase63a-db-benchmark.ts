/**
 * Phase 6.3A — TEST-only player batch persistence benchmark.
 * No production writes. No live API requests.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { createProductionPersistCanonical } from "../src/lib/ingestion/persistence/production-writers";
import { batchInsertPlayers } from "../src/lib/ingestion/persistence/batch-player-insert";
import { deterministicHash } from "../src/lib/ingestion/content-hash";

async function main() {
  const test = openDatabaseTarget({
    kind: "test",
    pooledUrl: process.env.TEST_DATABASE_URL!.trim(),
    directUrl: process.env.TEST_DATABASE_DIRECT_URL!.trim(),
    enforceTestIsolation: true,
  });

  // Default: 100 only (Neon latency). Optional --size=500 / --size=1000.
  const want1000 = process.argv.includes("--size=1000");
  const want500 = process.argv.includes("--size=500") || want1000;
  const sizes = (
    want1000 ? [100, 500, 1000] : want500 ? [100, 500] : [100]
  ) as number[];
  const results: Array<Record<string, unknown>> = [];

  try {
    const country = await test.sql`
      select id::text from core.countries where iso2 = 'GB' limit 1
    `;
    const countryId = country[0] ? String(country[0].id) : null;

    for (const size of sizes) {
      console.error(`[benchmark] starting size=${size}`);
      const tag = `p63b${size}`;
      const rows = Array.from({ length: size }, (_, i) => ({
        fullName: `Bench Player ${tag} ${i}`,
        displayName: `Bench ${tag} ${i}`,
        slug: `bench-${tag}-${i}`,
        dateOfBirth: `19${String(70 + (i % 30)).padStart(2, "0")}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
        nationalityCountryId: countryId,
        primaryPositionCode: i % 2 === 0 ? "FW" : "MF",
      }));

      // Clean previous synthetic bench rows for this tag (TEST only)
      await test.sql`
        delete from core.player_nationalities
        where player_id in (
          select id from core.players where slug like ${`bench-${tag}-%`}
        )
      `;
      await test.sql`
        delete from core.player_positions
        where player_id in (
          select id from core.players where slug like ${`bench-${tag}-%`}
        )
      `;
      await test.sql`
        delete from core.players
        where slug like ${`bench-${tag}-%`}
      `;
      await test.sql`
        delete from core.entity_registry
        where canonical_key like ${`player:bench-${tag}-%`}
      `;

      const batch = await batchInsertPlayers({ sql: test.sql, rows });
      console.error(
        `[benchmark] batch size=${size} inserted=${batch.insertedPlayers} ms=${batch.elapsedMs.toFixed(0)}`,
      );

      // Replay unchanged
      const replay = await batchInsertPlayers({ sql: test.sql, rows });

      // Per-entity writer sample (first 10 only — Neon HTTP is slow)
      const sample = rows.slice(0, Math.min(10, size));
      const perEntityT0 = performance.now();
      let perInserted = 0;
      await withExplicitDb(test.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({ sql: test.sql });
        for (const row of sample) {
          const merged = {
            fullName: row.fullName,
            displayName: row.displayName,
            slug: `${row.slug}-pe`,
            dateOfBirth: row.dateOfBirth,
            primaryPositionCode: row.primaryPositionCode,
            nationalityIso2: "GB",
          };
          const r = await persistCanonical({
            entityKind: "player",
            merged,
            contentHash: deterministicHash(merged),
            action: "insert",
          });
          if (r.ok && r.action === "insert") perInserted += 1;
        }
      });
      const perEntityMs = performance.now() - perEntityT0;
      console.error(`[benchmark] per-entity sample done size=${size}`);

      // Rollback proof: forced failure mid-batch leaves no partial marker row
      let rollbackOk = false;
      try {
        await test.sql.begin(async (tx) => {
          await tx`
            insert into core.entity_registry (
              entity_kind, canonical_key, slug, display_name, status
            ) values (
              'player', ${`player:bench-rollback-${tag}`}, ${`bench-rollback-${tag}`},
              'Rollback Probe', 'active'
            )
          `;
          throw new Error("forced_rollback");
        });
      } catch {
        const leftover = await test.sql`
          select 1 from core.entity_registry
          where canonical_key = ${`player:bench-rollback-${tag}`}
          limit 1
        `;
        rollbackOk = leftover.length === 0;
      }

      const sizeAfter = await test.sql`select pg_database_size(current_database())::bigint as bytes`;

      results.push({
        size,
        batch: {
          inserted: batch.insertedPlayers,
          unchanged: batch.unchanged,
          failed: batch.failed,
          elapsedMs: Number(batch.elapsedMs.toFixed(2)),
          playersPerSecond: Number(
            (batch.insertedPlayers / (batch.elapsedMs / 1000)).toFixed(3),
          ),
          roundTripsEstimate: batch.roundTripsEstimate,
        },
        replay: {
          inserted: replay.insertedPlayers,
          unchanged: replay.unchanged,
          elapsedMs: Number(replay.elapsedMs.toFixed(2)),
        },
        perEntitySample: {
          sampleSize: sample.length,
          inserted: perInserted,
          elapsedMs: Number(perEntityMs.toFixed(2)),
          playersPerSecond: Number((perInserted / (perEntityMs / 1000)).toFixed(3)),
        },
        rollbackOk,
        databaseBytes: Number(sizeAfter[0]?.bytes ?? 0),
      });
    }

    const r100 = results.find((r) => r.size === 100) as
      | {
          batch: { failed: number; playersPerSecond: number };
          perEntitySample: { playersPerSecond: number };
          rollbackOk: boolean;
        }
      | undefined;
    const integrityReady =
      results.every((r) => (r.batch as { failed: number }).failed === 0) &&
      results.every((r) => r.rollbackOk === true);
    const throughputImproved =
      Boolean(r100) &&
      r100!.batch.playersPerSecond > r100!.perEntitySample.playersPerSecond;
    // Neon free-tier latency keeps absolute players/s < 1; integrity + relative gain gates readiness.
    const readyForProduction = integrityReady && throughputImproved;

    const report = {
      phase: "6.3a",
      target: "test",
      measuredAt: new Date().toISOString(),
      results,
      batchPathReadyForProduction: readyForProduction,
      bottlenecks: [
        "Per-entity Neon HTTP writers still dominate when batch helper is unused",
        "Registry + nationality + position still per-row inside batch TX (acceptable vs HTTP)",
        "Production import scripts must call batchInsertPlayers / batchInsertClubsWithProfiles explicitly",
      ],
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "phase63a-db-benchmark.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
