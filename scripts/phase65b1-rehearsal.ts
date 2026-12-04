/**
 * TEST-only rollback for a player photograph row. No production writes and no R2 objects.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { reconcilePlayerUpload } from "../src/lib/media/player-resolution";
import { assertPhase65b1Approvals } from "./phase65b1/approvals";

async function main() {
  assertPhase65b1Approvals();
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (!testHost.includes("holy-rice") || testHost.includes("blue-frog") || testHost.includes("dark-tooth")) throw new Error("rehearsal target is not TEST");
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const before = await primary.sql`
      select (select count(*)::int from ingestion.external_entity_ids) as mappings,
             (select count(*)::int from core.media_assets) as media
    `;
    const entity = await test.sql<{ id: string }[]>`select id::text as id from core.entity_registry limit 1`;
    let rolledBack = false;
    if (entity[0]?.id) {
      try {
        await test.sql.begin(async (tx) => {
          await tx`
            insert into core.media_assets (
              bucket_kind, object_key, media_category, mime_type, byte_size, content_hash, license, attribution, source_provider
            ) values (
              'media', 'players/phase65b1-rehearsal/portrait/not-uploaded.webp', 'player_photo', 'image/webp', 1,
              'rehearsal', 'CC-BY-SA', 'synthetic rehearsal', 'test'
            )
          `;
          rolledBack = true;
          throw new Error("force rollback");
        });
      } catch (error) {
        rolledBack = rolledBack && error instanceof Error && error.message === "force rollback";
      }
    }
    const leftover = await test.sql<{ rows: number }[]>`
      select count(*)::int as rows from core.media_assets where object_key = 'players/phase65b1-rehearsal/portrait/not-uploaded.webp'
    `;
    const after = await primary.sql`
      select (select count(*)::int from ingestion.external_entity_ids) as mappings,
             (select count(*)::int from core.media_assets) as media
    `;
    const uploadFailure = reconcilePlayerUpload({ uploaded: true, persisted: false, key: "players/phase65b1-rehearsal/portrait/not-uploaded.webp", hash: "rehearsal" });
    const evidence = {
      phase: "6.5b.1",
      target: "TEST",
      rolledBack,
      leftoverRows: leftover[0]?.rows ?? null,
      primaryMappingsUnchanged: before[0]?.mappings === after[0]?.mappings,
      primaryMediaUnchanged: before[0]?.media === after[0]?.media,
      uploadFailure,
      liveObjectCreated: false,
    };
    await writeFile(join(process.cwd(), "docs", "ops", "phase65b1-test-evidence.json"), JSON.stringify({ rehearsal: evidence }, null, 2));
    const ok = rolledBack && leftover[0]?.rows === 0 && evidence.primaryMappingsUnchanged && evidence.primaryMediaUnchanged && uploadFailure.deleteObject === false;
    console.log(JSON.stringify({ ok, ...evidence }));
    if (!ok) process.exit(1);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
