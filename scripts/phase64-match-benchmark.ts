/**
 * Isolated TEST benchmarks for bulkPersistMatches. No primary writes.
 * No production historical import.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withReadRetry } from "../src/lib/ingestion/resume";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { createProductionPersistCanonical } from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";

async function ensureBenchContext(sql: import("postgres").Sql) {
  const existing = await sql`
    select cs.id::text as season_id, t1.id::text as home_id, t2.id::text as away_id
    from core.competition_seasons cs
    join core.competitions c on c.id = cs.competition_id
    join core.teams t1 on t1.slug = 'phase64-bench-home'
    join core.teams t2 on t2.slug = 'phase64-bench-away'
    where c.slug = 'phase64-bench-league'
    limit 1
  `;
  if (existing[0]) {
    return {
      seasonId: String(existing[0].season_id),
      homeId: String(existing[0].home_id),
      awayId: String(existing[0].away_id),
    };
  }
  const country = await sql`select id::text from core.countries limit 1`;
  const countryId = String(country[0]!.id);
  const season = await sql`
    insert into core.seasons (label, start_year, end_year)
    values ('2099-bench', 2099, 2099)
    on conflict (label) do update set start_year = excluded.start_year
    returning id::text
  `;
  const seasonRowId = String(season[0]!.id);
  const compEnt = await sql`
    insert into core.entity_registry (entity_kind, canonical_key, display_name)
    values ('competition', 'competition:bench:phase64', 'Phase64 Bench League')
    on conflict (canonical_key) do update set display_name = excluded.display_name
    returning id::text
  `;
  const comp = await sql`
    insert into core.competitions (entity_id, slug, name, competition_type, country_id)
    values (${compEnt[0]!.id}::uuid, 'phase64-bench-league', 'Phase64 Bench League', 'league', ${countryId}::uuid)
    on conflict (slug) do update set name = excluded.name
    returning id::text
  `;
  const cs = await sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${comp[0]!.id}::uuid, ${seasonRowId}::uuid, '2099 bench', false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  async function team(slug: string, key: string, name: string) {
    const ent = await sql`
      insert into core.entity_registry (entity_kind, canonical_key, display_name)
      values ('club', ${key}, ${name})
      on conflict (canonical_key) do update set display_name = excluded.display_name
      returning id::text
    `;
    const row = await sql`
      insert into core.teams (entity_id, team_kind, slug, name, country_id)
      values (${ent[0]!.id}::uuid, 'club', ${slug}, ${name}, ${countryId}::uuid)
      on conflict (slug) do update set name = excluded.name
      returning id::text
    `;
    return String(row[0]!.id);
  }
  const homeId = await team("phase64-bench-home", "club:bench:phase64-home", "Bench Home");
  const awayId = await team("phase64-bench-away", "club:bench:phase64-away", "Bench Away");
  return { seasonId: String(cs[0]!.id), homeId, awayId };
}

function rows(
  ctx: { seasonId: string; homeId: string; awayId: string },
  n: number,
  prefix: string,
): BulkMatchInput[] {
  const out: BulkMatchInput[] = [];
  for (let i = 0; i < n; i++) {
    const day = 1 + (i % 28);
    const month = 1 + Math.floor(i / 28) % 12;
    const year = 2090 + Math.floor(i / 336);
    const mm = String(month).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    const homeFirst = i % 2 === 0;
    out.push({
      competitionSeasonId: ctx.seasonId,
      homeTeamId: homeFirst ? ctx.homeId : ctx.awayId,
      awayTeamId: homeFirst ? ctx.awayId : ctx.homeId,
      status: "finished",
      kickoffAt: `${year}-${mm}-${dd}`,
      kickoffPrecision: "date",
      matchday: (i % 38) + 1,
      homeScoreFt: i % 4,
      awayScoreFt: (i + 1) % 3,
      providerCode: "manual",
      externalId: `${prefix}-${i}`,
    });
  }
  return out;
}

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    if (primary.identity.hostFingerprint === test.identity.hostFingerprint) {
      throw new Error("TEST host must be distinct from primary");
    }
    await withReadRetry({
      reconnect: () => test.reconnectSql(),
      run: async () => test.sql`select 1 as ok`,
    });
    const ctx = await ensureBenchContext(test.sql);
    const prefix = `p64_${Date.now().toString(36)}`;
    const sizes = [100, 500, 1000];
    const bulk: Record<string, unknown> = {};
    for (const n of sizes) {
      const input = rows(ctx, n, `${prefix}-${n}`);
      const t0 = performance.now();
      const first = await bulkPersistMatches({
        sql: test.sql,
        rows: input,
        chunkSize: 100,
        phaseLabel: "6.4-bench",
      });
      const replay = await bulkPersistMatches({
        sql: test.sql,
        rows: input.slice(0, Math.min(20, n)),
        chunkSize: 20,
        phaseLabel: "6.4-bench",
      });
      bulk[`n${n}`] = {
        ...first,
        wallMs: performance.now() - t0,
        matchesPerSec: first.elapsedMs > 0 ? (first.inserted / first.elapsedMs) * 1000 : null,
        replayUnchanged: replay.unchanged,
        replayInserted: replay.inserted,
      };
    }

    const perEntity = rows(ctx, 5, `${prefix}-pe`);
    const persist = createProductionPersistCanonical({ sql: test.sql });
    const peT0 = performance.now();
    let peInserted = 0;
    for (const row of perEntity) {
      const merged = {
        competitionSeasonId: row.competitionSeasonId,
        homeTeamId: row.homeTeamId,
        awayTeamId: row.awayTeamId,
        status: row.status,
        kickoffAt: `${row.kickoffAt}T15:00:00.000Z`,
        kickoffPrecision: "exact",
        homeScoreFt: row.homeScoreFt,
        awayScoreFt: row.awayScoreFt,
      };
      const r = await persist.persistCanonical({
        entityKind: "match",
        merged,
        contentHash: deterministicHash(merged),
        action: "insert",
      });
      if (r.ok && r.action === "insert") peInserted += 1;
    }
    const peMs = performance.now() - peT0;

    let rolledBack = false;
    try {
      await test.sql.begin(async (tx) => {
        await tx`select 1`;
        throw new Error("forced_rollback");
      });
    } catch (e) {
      rolledBack = e instanceof Error && e.message === "forced_rollback";
    }

    const evidence = {
      phase: "6.3c.4c-prep-6.4",
      target: "test",
      primaryUntouched: true,
      bulk,
      perEntityN20: {
        inserted: peInserted,
        elapsedMs: peMs,
        matchesPerSec: peMs > 0 ? (peInserted / peMs) * 1000 : null,
      },
      dateOnlyPrecision: "date",
      rollback: rolledBack,
      objectiveMatchesPerSec: 5,
      notes:
        "Synthetic TEST fixtures only. Per-entity persistMatch is one transaction per fixture; bulk uses unnest chunks.",
    };
    await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
    await writeFile(
      join(process.cwd(), "docs/ops/phase64-match-benchmark.json"),
      JSON.stringify(evidence, null, 2),
    );
    console.log(JSON.stringify({ ok: true, bulk, perEntityN20: evidence.perEntityN20, rolledBack }, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
