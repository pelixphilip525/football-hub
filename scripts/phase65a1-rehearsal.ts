/**
 * TEST-only identity rollback. No production writes and no R2 objects.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";

async function main() {
  assertPhase65a1Approvals();
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (!testHost.includes("holy-rice")) throw new Error("rehearsal target is not TEST");
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const before = await primary.sql`select count(*)::int as rows from ingestion.external_entity_ids`;
    const entity = await test.sql<{ id: string }[]>`select id::text as id from core.entity_registry limit 1`;
    let rolledBack = false;
    if (entity[0]?.id) {
      try {
        await test.sql.begin(async (tx) => {
          await tx`
            insert into ingestion.external_entity_ids
              (provider_code, entity_kind, external_id, canonical_entity_id, confidence)
            values ('wikidata', 'club', 'Q65A1REHEARSAL', ${entity[0]!.id}::uuid, 'rehearsal')
          `;
          throw new Error("force rollback");
        });
      } catch (error) {
        rolledBack = error instanceof Error && error.message === "force rollback";
      }
    }
    const leftover = await test.sql<{ rows: number }[]>`
      select count(*)::int as rows from ingestion.external_entity_ids where external_id = 'Q65A1REHEARSAL'
    `;
    const after = await primary.sql`select count(*)::int as rows from ingestion.external_entity_ids`;
    const evidence = {
      phase: "6.5a.1",
      target: "TEST",
      rolledBack,
      leftoverRows: leftover[0]?.rows ?? null,
      primaryMappingsBefore: before[0]?.rows ?? null,
      primaryMappingsAfter: after[0]?.rows ?? null,
      liveObjectCreated: false,
    };
    await writeFile(join(process.cwd(), "docs", "ops", "phase65a1-test-evidence.json"), JSON.stringify({ rehearsal: evidence }, null, 2));
    if (!rolledBack || leftover[0]?.rows !== 0 || before[0]?.rows !== after[0]?.rows) {
      console.log(JSON.stringify({ ok: false, ...evidence }));
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, ...evidence }));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "rehearsal_failed";
  console.log(JSON.stringify({ ok: false, message: message.slice(0, 300) }));
  process.exit(1);
});
