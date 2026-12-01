/**
 * Drizzle kit config for Phase 3.2 isolated-branch migration ONLY.
 * Uses TEST_DATABASE_DIRECT_URL — never DATABASE_URL / DATABASE_DIRECT_URL.
 */
import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";
import { existsSync } from "node:fs";
import { assertIsolatedTestBranchGate } from "./src/lib/db/test-branch";

if (existsSync(".env.local")) {
  config({ path: ".env.local", quiet: true });
}
if (existsSync(".env")) {
  config({ path: ".env", quiet: true });
}

const gate = assertIsolatedTestBranchGate(process.env);
if (!gate.ok) {
  throw new Error(`[drizzle.config.rehearsal] ${gate.message}`);
}

const directUrl = process.env.TEST_DATABASE_DIRECT_URL?.trim();
if (!directUrl) {
  throw new Error(
    "[drizzle.config.rehearsal] TEST_DATABASE_DIRECT_URL missing after gate (unexpected).",
  );
}

export default defineConfig({
  schema: "./src/lib/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: directUrl,
  },
  strict: true,
  verbose: true,
  schemaFilter: [
    "core",
    "matches",
    "statistics",
    "history",
    "ingestion",
    "system",
    "app",
  ],
});
