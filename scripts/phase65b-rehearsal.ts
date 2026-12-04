/**
 * TEST-only player mapping and photograph rollback.
 * No production writes and no R2 objects.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { reconcilePlayerUpload } from "../src/lib/media/player-resolution";
import { assertPhase65bApprovals } from "./phase65b/approvals";

async function main() {
  assertPhase65bApprovals();
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (!testHost.includes("holy-rice") || testHost.includes("blue-frog") || testHost.includes("dark-tooth")) {
    throw new Error("rehearsal target is not TEST");
  }
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const primaryBefore = await primary.sql`
      select
        (select count(*)::int from ingestion.external_entity_ids) as mappings,
        (select count(*)::int from core.media_assets) as media,
        (select count(*)::int from core.players) as players
    `;
    const entity = await test.sql<{ id: string }[]>`select id::text as id from core.entity_registry limit 1`;
    let rolledBack = false;
    if (entity[0]?.id) {
      try {
        await test.sql.begin(async (tx) => {
          await tx`
            insert into ingestion.external_entity_ids
              (provider_code, entity_kind, external_id, canonical_entity_id, confidence)
            values ('wikidata', 'player', 'Q65BREHEARSAL', ${entity[0]!.id}::uuid, 'rehearsal')
          `;
          await tx`
            insert into core.media_assets (
              bucket_kind, object_key, media_category, mime_type, byte_size, content_hash, license, attribution, source_provider
            ) values (
              'media', 'players/phase65b-rehearsal/portrait/not-uploaded.webp', 'player_photo', 'image/webp', 1,
              'rehearsal', 'CC0', 'synthetic rehearsal', 'test'
            )
          `;
          rolledBack = true;
          throw new Error("force rollback");
        });
      } catch (error) {
        rolledBack = rolledBack && error instanceof Error && error.message === "force rollback";
      }
    }
    const leftover = await test.sql<{ mappings: number; media: number }[]>`
      select
        (select count(*)::int from ingestion.external_entity_ids where external_id = 'Q65BREHEARSAL') as mappings,
        (select count(*)::int from core.media_assets where object_key = 'players/phase65b-rehearsal/portrait/not-uploaded.webp') as media
    `;
    const primaryAfter = await primary.sql`
      select
        (select count(*)::int from ingestion.external_entity_ids) as mappings,
        (select count(*)::int from core.media_assets) as media,
        (select count(*)::int from core.players) as players
    `;
    const uploadFailure = reconcilePlayerUpload({
      uploaded: true,
      persisted: false,
      key: "players/phase65b-rehearsal/portrait/not-uploaded.webp",
      hash: "rehearsal",
    });
    const evidence = {
      phase: "6.5b",
      target: "TEST",
      rolledBack,
      leftoverMappings: leftover[0]?.mappings ?? null,
      leftoverMedia: leftover[0]?.media ?? null,
      primaryMappingsBefore: primaryBefore[0]?.mappings ?? null,
      primaryMappingsAfter: primaryAfter[0]?.mappings ?? null,
      primaryMediaBefore: primaryBefore[0]?.media ?? null,
      primaryMediaAfter: primaryAfter[0]?.media ?? null,
      primaryPlayersUnchanged: primaryBefore[0]?.players === primaryAfter[0]?.players,
      uploadFailure,
      liveObjectCreated: false,
    };
    await writeFile(join(process.cwd(), "docs", "ops", "phase65b-test-evidence.json"), JSON.stringify({ rehearsal: evidence }, null, 2));
    const ok = rolledBack
      && leftover[0]?.mappings === 0
      && leftover[0]?.media === 0
      && primaryBefore[0]?.mappings === primaryAfter[0]?.mappings
      && primaryBefore[0]?.media === primaryAfter[0]?.media
      && uploadFailure.deleteObject === false
      && uploadFailure.status === "unassociated";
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
