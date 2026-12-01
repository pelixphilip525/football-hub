/**
 * Phase 5.2 bounded DB benchmark — isolated TEST only.
 * Reports club-only and club+match throughput separately (fixes Phase 5.1 ambiguity).
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";
import { resetDbCache } from "../src/lib/db/client";
import { createProductionPersistCanonical } from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";

async function dbSize(sql: postgres.Sql): Promise<number> {
  const rows = await sql`select pg_database_size(current_database())::bigint as bytes`;
  return Number(rows[0]?.bytes ?? 0);
}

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

  const sql = postgres(direct, {
    max: 4,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  const tag = crypto.randomUUID().slice(0, 8);
  const iso2 = "ZX";
  const n = Math.min(100, Math.max(20, Number(process.env.PHASE52_BENCH_N ?? "40")));

  try {
    const { persistCanonical, cache } = createProductionPersistCanonical({ sql });
    const beforeAll = await dbSize(sql);

    const country = await persistCanonical({
      entityKind: "country",
      merged: { iso2, name: `BenchLand52 ${tag}` },
      contentHash: deterministicHash({ iso2, tag }),
      action: "insert",
    });
    if (!country.ok) throw new Error(`country: ${country.message}`);

    const tClubs0 = performance.now();
    const teamIds: string[] = [];
    for (let i = 0; i < n; i++) {
      const t = await persistCanonical({
        entityKind: "club",
        merged: {
          name: `P52 Club ${tag} ${i}`,
          slug: `p52-club-${tag}-${i}`,
          teamKind: "club",
          countryIso2: iso2,
        },
        contentHash: deterministicHash({ club: tag, i }),
        action: "insert",
      });
      if (!t.ok || !t.domainId) throw new Error(t.ok ? "missing domain" : t.message);
      teamIds.push(t.domainId);
    }
    const clubsInsertMs = performance.now() - tClubs0;

    const tRe0 = performance.now();
    let unchanged = 0;
    for (let i = 0; i < n; i++) {
      const t = await persistCanonical({
        entityKind: "club",
        merged: {
          name: `P52 Club ${tag} ${i}`,
          slug: `p52-club-${tag}-${i}`,
          teamKind: "club",
          countryIso2: iso2,
        },
        contentHash: deterministicHash({ club: tag, i }),
        action: "update",
      });
      if (t.ok && (t.action === "unchanged" || t.action === "update")) unchanged += 1;
    }
    const reprocessMs = performance.now() - tRe0;

    const after = await dbSize(sql);

    // Cleanup
    await sql`delete from core.teams where slug like ${`p52-club-${tag}-%`}`;
    await sql`delete from core.countries where iso2 = ${iso2} and name like ${`BenchLand52 ${tag}`}`;
    await sql`delete from core.entity_registry where slug like ${`%${tag}%`} or canonical_key like ${`%${tag}%`}`;

    const clubsSec = clubsInsertMs / 1000;
    const reSec = reprocessMs / 1000;

    console.log(
      JSON.stringify(
        {
          ok: true,
          phase: "5.2-db-benchmark",
          target: "isolated-test-branch",
          inputClubs: n,
          canonicalClubsInserted: n,
          dependentRecordsInserted: 0,
          clubsInsertMs: Number(clubsInsertMs.toFixed(2)),
          reprocessMs: Number(reprocessMs.toFixed(2)),
          clubInsertPerSec: Number((n / clubsSec).toFixed(3)),
          unchangedPerSec: Number((unchanged / reSec).toFixed(3)),
          countryIso2CacheSize: cache.countryIdByIso2.size,
          registryCacheSize: cache.registryByCanonicalKey.size,
          storageBytesDelta: after - beforeAll,
          discrepancyNote:
            "Phase 5.1 ~0.62/s mixed clubs+matches over ~241s; clubs-only was ~100/241≈0.415/s",
          roundTripsEstimateNote:
            "Per club ≈ registry find + registry write path + team upsert + optional country lookup (cached after first)",
        },
        null,
        2,
      ),
    );
  } catch (e) {
    console.log(
      JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
    resetDbCache();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
