/**
 * TEST-only media rollback. No production rows and no R2 objects.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertPhase65aApprovals } from "./phase65a/approvals";

async function main() {
  assertPhase65aApprovals();
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (!testHost.includes("holy-rice") || testHost.includes("dark-tooth") || testHost.includes("blue-frog")) {
    throw new Error("TEST target is not isolated");
  }
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const before = await test.sql`select pg_database_size(current_database())::bigint as bytes, count(*)::int as rows from core.media_assets`;
    const primaryBefore = await primary.sql`select count(*)::int as rows from core.media_assets`;
    let committed = true;
    try {
      await test.sql.begin(async (tx) => {
        await tx`
          insert into core.media_assets (
            bucket_kind, object_key, media_category, mime_type, byte_size, content_hash, license, attribution, source_provider
          ) values (
            'media', 'phase65a-rehearsal/not-uploaded.webp', 'national_emblem', 'image/webp', 1,
            'rehearsal', 'CC0', 'synthetic rehearsal', 'test'
          )
        `;
        const visible = await tx`select count(*)::int as rows from core.media_assets where object_key = 'phase65a-rehearsal/not-uploaded.webp'`;
        if (visible[0]?.rows !== 1) throw new Error("rehearsal row was not visible inside the transaction");
        committed = false;
        throw new Error("force rollback");
      });
    } catch (error) {
      if (committed || !(error instanceof Error) || error.message !== "force rollback") throw error;
    }
    const after = await test.sql`select pg_database_size(current_database())::bigint as bytes, count(*)::int as rows from core.media_assets where object_key = 'phase65a-rehearsal/not-uploaded.webp'`;
    const primaryAfter = await primary.sql`select count(*)::int as rows from core.media_assets`;
    if (after[0]?.rows !== 0) throw new Error("TEST rehearsal row committed");
    if (primaryAfter[0]?.rows !== primaryBefore[0]?.rows) throw new Error("primary media count changed");
    console.log(JSON.stringify({
      ok: true,
      rolledBack: true,
      testRows: after[0]?.rows,
      testBytesBefore: Number(before[0]?.bytes),
      testBytesAfter: Number(after[0]?.bytes),
      primaryMediaRows: primaryAfter[0]?.rows,
    }));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
