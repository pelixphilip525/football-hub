import { readFileSync } from "node:fs";
import path from "node:path";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { persistResolvedFixture } from "../src/lib/ingestion/persistence/resolved-fixture";

loadLocalEnv();

const FIXTURE = "1035037";

function load(name: string) {
  return JSON.parse(readFileSync(path.join(".tmp", "football-sync", "responses", "sprint", name), "utf8")).payload;
}

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    const result = await persistResolvedFixture(primary.sql, {
      fixtureExternalId: FIXTURE,
      eventsPayload: load(`af-events-${FIXTURE}.json`),
      statisticsPayload: load(`af-statistics-${FIXTURE}.json`),
      lineupsPayload: load(`af-lineups-${FIXTURE}.json`),
      playersPayload: load(`af-players-${FIXTURE}.json`),
    });
    console.log(JSON.stringify({ ok: true, providerRequests: 0, ...result }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "import_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
