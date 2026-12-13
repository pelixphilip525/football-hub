import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createSqlStore } from "../src/lib/api-management";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import type { CollectionCheckpoint } from "../src/lib/media/collection/engine";
import { migrateMediaCheckpoint } from "../src/lib/workers/bounded-media";

loadLocalEnv();

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const localPath = join(process.cwd(), ".tmp", "media-collect", "checkpoint.json");
  const local = JSON.parse(await readFile(localPath, "utf8")) as CollectionCheckpoint;
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    const result = await migrateMediaCheckpoint(primary.sql, createSqlStore(primary.sql), local);
    console.log(JSON.stringify({ ok: true, ...result }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "media_checkpoint_migration_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
