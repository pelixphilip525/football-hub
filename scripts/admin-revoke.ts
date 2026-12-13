import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

import { applyAdminRevoke, revokeDecision, supabaseUserPresence } from "../src/lib/admin/bootstrap";
import { adminIdsFromJson, ADMIN_META_KEY } from "../src/lib/admin/access";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";

const target = process.argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length) ?? "";
const removeId = process.argv.find((arg) => arg.startsWith("--remove="))?.slice("--remove=".length) ?? "";
const keepId = process.argv.find((arg) => arg.startsWith("--keep="))?.slice("--keep=".length) ?? "";
const approve = process.argv.includes("--approve");

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const hostsDiffer = test.identity.hostFingerprint !== primary.identity.hostFingerprint;
    const removeUserPresence = await supabaseUserPresence(removeId);
    const decision = revokeDecision({ target, removeId, keepId, approve, hostsDiffer, removeUserPresence });
    if (!decision.write) {
      console.log(JSON.stringify({ target: target || null, write: false, stale: removeUserPresence, reason: decision.reason }));
      if (!decision.ok) process.exitCode = 1;
      return;
    }
    const writeRevoke = () => test.sql.begin((tx) => applyAdminRevoke(tx, removeId, keepId));
    let result: Awaited<ReturnType<typeof writeRevoke>>;
    try {
      result = await writeRevoke();
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "concurrent_admin_list_update") throw error;
      result = await writeRevoke();
    }
    const [testRow] = await test.sql<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
    const [primaryRow] = await primary.sql<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
    const testIds = adminIdsFromJson(testRow?.value_json);
    const primaryIds = adminIdsFromJson(primaryRow?.value_json);
    console.log(JSON.stringify({
      target,
      write: true,
      removed: result.removed,
      count: result.count,
      stale: removeUserPresence,
      keepPresent: testIds.includes(keepId),
      stalePresent: testIds.includes(removeId),
      primaryCount: primaryIds.length,
    }));
  } catch {
    console.error("revoke failed");
    process.exitCode = 1;
  } finally {
    await test.end();
    await primary.end();
  }
}

main();
