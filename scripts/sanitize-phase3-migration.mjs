/**
 * ONE-TIME Phase 3 bootstrap helper.
 *
 * Historical context: the first `db:generate` after Phase 2 had no `0000_snapshot.json`,
 * so drizzle-kit emitted CREATE TABLE for Phase 2 tables inside 0001. This script
 * stripped those recreations and prepended additive ALTER COLUMN statements.
 *
 * Routine workflow after the baseline snapshot (`drizzle/meta/0001_snapshot.json`)
 * matches TypeScript schemas: `npm run db:generate` alone is sufficient.
 * Do NOT re-run this against a healthy incremental migration.
 *
 * Never modifies `0000_phase2_schemas.sql`.
 * Does not add IF NOT EXISTS to CREATE TABLE / CREATE INDEX (avoids hiding drift).
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";

const drizzleDir = "drizzle";
const files = readdirSync(drizzleDir).filter(
  (f) => f.startsWith("0001_") && f.endsWith(".sql"),
);
if (files.length !== 1) {
  throw new Error(`Expected one 0001_*.sql, found: ${files.join(", ")}`);
}

const srcPath = path.join(drizzleDir, files[0]);
const destPath = path.join(drizzleDir, "0001_phase3_football_schema.sql");
let sql = readFileSync(srcPath, "utf8");

const existingTables = new Set([
  "core.entity_registry",
  "ingestion.sync_checkpoints",
  "system.infrastructure_meta",
  "app.user_profiles",
]);

sql = sql.replace(/CREATE SCHEMA "(\w+)";/g, 'CREATE SCHEMA IF NOT EXISTS "$1";');

for (const full of existingTables) {
  const [schema, table] = full.split(".");
  const re = new RegExp(
    `CREATE TABLE "${schema}"\\."${table}" \\([\\s\\S]*?\\);\\s*--> statement-breakpoint\\s*`,
    "g",
  );
  sql = sql.replace(re, "");
}

// Intentionally do NOT rewrite CREATE TABLE / INDEX with IF NOT EXISTS.
// Strip unique indexes that duplicate Phase 2 table CONSTRAINT names.
sql = sql.replace(
  /CREATE UNIQUE INDEX "entity_registry_canonical_key_unique"[\s\S]*?--> statement-breakpoint\s*/g,
  "-- entity_registry_canonical_key_unique already exists from Phase 2.\n",
);
sql = sql.replace(
  /CREATE UNIQUE INDEX "infrastructure_meta_key_unique"[\s\S]*?--> statement-breakpoint\s*/g,
  "-- infrastructure_meta_key_unique already exists from Phase 2.\n",
);
sql = sql.replace(
  /CREATE UNIQUE INDEX "user_profiles_supabase_user_id_unique"[\s\S]*?--> statement-breakpoint\s*/g,
  "-- user_profiles_supabase_user_id_unique already exists from Phase 2.\n",
);

const preamble = `-- Phase 3 football schema (additive).
-- Does NOT modify 0000_phase2_schemas.sql.
-- Safe for databases that already have Phase 2 foundation tables.
-- Review before apply. Do not use drizzle-kit push.
-- CREATE TABLE / INDEX are exact (no IF NOT EXISTS) so drift is visible.
-- Phase 2 table extensions use ADD COLUMN IF NOT EXISTS only.
-- Does not recreate Phase 2 UNIQUE constraints as indexes.

-- Extend Phase 2 tables (additive columns only)
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "slug" text;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "display_name" text;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "merged_into_id" uuid;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "metadata" jsonb;

ALTER TABLE "ingestion"."sync_checkpoints" ADD COLUMN IF NOT EXISTS "coverage_json" jsonb;
ALTER TABLE "ingestion"."sync_checkpoints" ADD COLUMN IF NOT EXISTS "last_success_at" timestamp with time zone;

ALTER TABLE "system"."infrastructure_meta" ADD COLUMN IF NOT EXISTS "value_json" jsonb;

ALTER TABLE "app"."user_profiles" ADD COLUMN IF NOT EXISTS "locale" text;
ALTER TABLE "app"."user_profiles" ADD COLUMN IF NOT EXISTS "timezone" text;
ALTER TABLE "app"."user_profiles" ADD COLUMN IF NOT EXISTS "avatar_media_id" uuid;

--> statement-breakpoint

`;

const out = preamble + sql;
writeFileSync(destPath, out, "utf8");

const journalPath = path.join(drizzleDir, "meta", "_journal.json");
if (existsSync(journalPath)) {
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const last = journal.entries[journal.entries.length - 1];
  if (last) {
    last.tag = "0001_phase3_football_schema";
  }
  writeFileSync(journalPath, JSON.stringify(journal, null, 2) + "\n", "utf8");
}

console.log(
  JSON.stringify(
    {
      source: files[0],
      dest: "0001_phase3_football_schema.sql",
      bytes: out.length,
      hasDrop: /\bDROP\b/i.test(out),
      hasTruncate: /\bTRUNCATE\b/i.test(out),
      createsEntityRegistry: /CREATE TABLE(?: IF NOT EXISTS)? "core"\."entity_registry"/i.test(
        out,
      ),
      note: "One-time bootstrap tool — prefer db:generate against 0001_snapshot.json",
    },
    null,
    2,
  ),
);
