/**
 * Phase 5.1 database-backed ingestion benchmark — TEST Neon only.
 * Bounded sizes: 100 and 500 (1000 optional via PHASE51_BENCH_MAX).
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

type Bench = {
  n: number;
  insertMs: number;
  reprocessMs: number;
  insertPerSec: number;
  unchangedPerSec: number;
  storageBytesDelta: number | null;
  roundTripsEstimate: number;
};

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

  const sql = postgres(direct, { max: 4, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  const tag = crypto.randomUUID().slice(0, 8);
  const iso2 = "ZY";
  const maxN = Number(process.env.PHASE51_BENCH_MAX ?? "500");
  const sizes = [100, 500, 1000].filter((n) => n <= maxN);
  const benches: Bench[] = [];

  try {
    console.error(JSON.stringify({ stage: "start", tag, sizes }));
    const { persistCanonical } = createProductionPersistCanonical({ sql });

    const country = await persistCanonical({
      entityKind: "country",
      merged: { iso2, name: `BenchLand ${tag}` },
      contentHash: deterministicHash({ iso2, tag }),
      action: "insert",
    });
    if (!country.ok) throw new Error(`country: ${country.message}`);

    const comp = await persistCanonical({
      entityKind: "competition",
      merged: {
        name: `Bench League ${tag}`,
        slug: `bench-league-${tag}`,
        competitionType: "league",
        countryIso2: iso2,
      },
      contentHash: deterministicHash({ comp: tag }),
      action: "insert",
    });
    if (!comp.ok) throw new Error(`competition: ${comp.message}`);

    const seasonLabel = "2097/98";
    const season = await persistCanonical({
      entityKind: "competition_season",
      merged: {
        competitionId: comp.domainId,
        seasonLabel,
        startYear: 2097,
        endYear: 2098,
        name: `bench-${tag}`,
      },
      contentHash: deterministicHash({ season: tag }),
      action: "insert",
    });
    if (!season.ok) throw new Error(`season: ${season.message}`);
    console.error(JSON.stringify({ stage: "seed_ok", seasonId: season.domainId }));

    for (const n of sizes) {
      const before = await dbSize(sql);
      const teamIds: string[] = [];
      const tInsert0 = performance.now();
      for (let i = 0; i < n; i++) {
        const t = await persistCanonical({
          entityKind: "club",
          merged: {
            name: `Bench Club ${tag} ${i}`,
            slug: `bench-club-${tag}-${i}`,
            teamKind: "club",
            countryIso2: iso2,
          },
          contentHash: deterministicHash({ club: tag, i }),
          action: "insert",
        });
        if (!t.ok || !t.domainId) throw new Error(t.ok ? "missing domain" : t.message);
        teamIds.push(t.domainId);
        if (i > 0 && i % 50 === 0) {
          console.error(JSON.stringify({ stage: "clubs", n, i }));
        }
      }

      const matchCount = Math.min(n, Math.floor(n / 2));
      for (let i = 0; i < matchCount; i++) {
        const home = teamIds[i]!;
        const away = teamIds[(i + 1) % teamIds.length]!;
        if (home === away) continue;
        const payload = {
          competitionSeasonId: season.domainId,
          homeTeamId: home,
          awayTeamId: away,
          kickoffAt: new Date(Date.UTC(2097, 7, 1 + (i % 27), 15, 0, 0)).toISOString(),
          status: "scheduled",
        };
        const r = await persistCanonical({
          entityKind: "match",
          merged: payload,
          contentHash: deterministicHash(payload),
          action: "insert",
        });
        if (!r.ok) throw new Error(r.message);
      }
      const insertMs = performance.now() - tInsert0;

      const tRe0 = performance.now();
      let unchanged = 0;
      for (let i = 0; i < n; i++) {
        const t = await persistCanonical({
          entityKind: "club",
          merged: {
            name: `Bench Club ${tag} ${i}`,
            slug: `bench-club-${tag}-${i}`,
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

      benches.push({
        n,
        insertMs: Number(insertMs.toFixed(2)),
        reprocessMs: Number(reprocessMs.toFixed(2)),
        insertPerSec: Number(((n + matchCount) / (insertMs / 1000)).toFixed(2)),
        unchangedPerSec: Number((unchanged / (reprocessMs / 1000)).toFixed(2)),
        storageBytesDelta: after - before,
        roundTripsEstimate: n * 4 + matchCount * 3 + n * 2,
      });

      await sql`delete from matches.match_scores where match_id in (
        select id from matches.matches where competition_season_id = ${season.domainId!}
      )`;
      await sql`delete from matches.match_status_history where match_id in (
        select id from matches.matches where competition_season_id = ${season.domainId!}
      )`;
      await sql`delete from matches.matches where competition_season_id = ${season.domainId!}`;
      await sql`delete from core.teams where slug like ${`bench-club-${tag}-%`}`;
      console.error(JSON.stringify({ stage: "size_done", n, insertMs, reprocessMs }));
    }

    await sql`delete from core.competition_seasons where id = ${season.domainId!}`;
    await sql`delete from core.competitions where slug = ${`bench-league-${tag}`}`;
    await sql`delete from core.countries where iso2 = ${iso2} and name like ${`BenchLand ${tag}`}`;
    await sql`delete from core.entity_registry where slug like ${`%${tag}%`} or canonical_key like ${`%${tag}%`}`;

    console.log(
      JSON.stringify(
        {
          ok: true,
          target: "isolated-test-branch",
          phase: "5.1-db-benchmark",
          note: "PostgreSQL-backed via production writers; not comparable to in-memory Phase 5 benches",
          benches,
        },
        null,
        2,
      ),
    );
  } catch (e) {
    console.log(
      JSON.stringify({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        benches,
      }),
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
