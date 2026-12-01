import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";
import { existsSync } from "node:fs";

if (existsSync(".env.local")) {
  config({ path: ".env.local", quiet: true });
}
if (existsSync(".env")) {
  config({ path: ".env", quiet: true });
}

const directUrl =
  process.env.DATABASE_DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();

if (!directUrl) {
  // drizzle-kit still needs a string; generate/migrate will fail clearly later
  console.warn(
    "[drizzle.config] DATABASE_DIRECT_URL / DATABASE_URL not set — migrations unavailable until configured.",
  );
}

export default defineConfig({
  schema: "./src/lib/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: directUrl || "postgresql://localhost:5432/football_hub",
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
