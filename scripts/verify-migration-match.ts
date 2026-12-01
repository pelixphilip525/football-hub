import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";

type HistoryRow = { id: number; hash: string; created_at: string };

async function main() {
  const url = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL missing");

  const phase2Sql = readFileSync("drizzle/0000_phase2_schemas.sql", "utf8");
  const phase3Path = "drizzle/0001_phase3_football_schema.sql";
  const phase3Sql = existsSync(phase3Path)
    ? readFileSync(phase3Path, "utf8")
    : null;
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const hasPhase3Snapshot = existsSync("drizzle/meta/0001_snapshot.json");
  const hasPhase0Snapshot = existsSync("drizzle/meta/0000_snapshot.json");

  const localPhase2Sha = createHash("sha256").update(phase2Sql).digest("hex");
  const localPhase3Sha = phase3Sql
    ? createHash("sha256").update(phase3Sql).digest("hex")
    : null;

  const sql = neon(url);
  const history = (await sql`
    select id, hash, created_at
    from drizzle.__drizzle_migrations
    order by created_at
  `) as HistoryRow[];

  const schemas = await sql`
    select nspname
    from pg_namespace
    where nspname in ('core','matches','statistics','history','ingestion','system','app','drizzle')
    order by nspname
  `;

  const appliedTables = await sql`
    select table_schema, table_name
    from information_schema.tables
    where table_schema in ('core','matches','statistics','history','ingestion','system','app')
      and table_type = 'BASE TABLE'
    order by table_schema, table_name
  `;

  const phase2TablesExpected = [
    "core.entity_registry",
    "ingestion.sync_checkpoints",
    "system.infrastructure_meta",
    "app.user_profiles",
  ];
  const appliedSet = new Set(
    appliedTables.map((t) => `${t.table_schema}.${t.table_name}`),
  );
  const phase2Present = phase2TablesExpected.every((t) => appliedSet.has(t));

  // Phase 3 representative tables — if any exist, migration was applied (or pushed).
  const phase3Markers = [
    "core.teams",
    "matches.matches",
    "statistics.player_match_statistics",
    "history.transfers",
  ];
  const phase3MarkerHits = phase3Markers.filter((t) => appliedSet.has(t));
  const phase3Applied = phase3MarkerHits.length === phase3Markers.length;
  const phase3Partial = phase3MarkerHits.length > 0 && !phase3Applied;

  const journalTags: string[] = journal.entries.map(
    (e: { tag: string }) => e.tag,
  );
  const historyCount = history.length;

  const report = {
    journalEntries: journal.entries,
    journalTags,
    localPhase2Sha256: localPhase2Sha,
    localPhase3Sha256: localPhase3Sha,
    hasPhase0Snapshot,
    hasPhase3Snapshot,
    drizzleHistory: history,
    historyCount,
    phase2: {
      migrationFile: "0000_phase2_schemas.sql",
      expectedApplied: true,
      tablesPresent: phase2Present,
      historyImpliesApplied: historyCount >= 1,
      status:
        phase2Present && historyCount >= 1
          ? "applied"
          : phase2Present
            ? "tables_present_history_unclear"
            : "missing",
    },
    phase3: {
      migrationFile: "0001_phase3_football_schema.sql",
      pendingFilePresent: Boolean(phase3Sql),
      markerTablesFound: phase3MarkerHits,
      status: phase3Applied
        ? "applied"
        : phase3Partial
          ? "partial_or_diverged"
          : "pending",
      note:
        phase3Applied
          ? "Phase 3 marker tables exist on primary."
          : "Phase 3 is NOT reported as applied — do not treat pending SQL as live.",
    },
    schemas: schemas.map((s) => s.nspname),
    appliedTableCount: appliedTables.length,
    hashNote:
      "Drizzle stores its own migration hash; compare presence/order, not necessarily raw file sha.",
  };

  console.log(JSON.stringify(report, null, 2));

  if (!phase2Present) {
    console.error("Phase 2 foundation tables missing on target database.");
    process.exit(1);
  }
  if (phase3Partial) {
    console.error("Phase 3 appears partially applied — investigate before migrate.");
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
