import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { applyAdminGrant, bootstrapDecision, PRODUCTION_ADMIN_CONFIRMATION, verifySupabaseUser } from "../src/lib/admin/bootstrap";

const target = process.argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length) ?? "";
const userId = process.argv.find((arg) => arg.startsWith("--user="))?.slice("--user=".length) ?? "";
const approve = process.argv.includes("--approve");
const productionConfirmation = process.argv.find((arg) => arg.startsWith("--confirm="))?.slice("--confirm=".length);

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const hostsDiffer = test.identity.hostFingerprint !== primary.identity.hostFingerprint;
    const userVerified = await verifySupabaseUser(userId);
    const decision = bootstrapDecision({
      target,
      userId,
      approve,
      hostsDiffer,
      userVerified,
      productionConfirmation,
    });
    if (!decision.write) {
      console.log(JSON.stringify({ target: target || null, write: false, verified: userVerified, reason: decision.reason }));
      if (!decision.ok) process.exitCode = 1;
      return;
    }
    const selected = target === "test" ? test : primary;
    if (target === "primary" && productionConfirmation !== PRODUCTION_ADMIN_CONFIRMATION) {
      console.log(JSON.stringify({ target, write: false, reason: "Production confirmation did not match." }));
      process.exitCode = 1;
      return;
    }
    const writeGrant = () => selected.sql.begin((tx) => applyAdminGrant(tx, userId));
    let result: Awaited<ReturnType<typeof writeGrant>>;
    try {
      result = await writeGrant();
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "concurrent_admin_list_update") throw error;
      result = await writeGrant();
    }
    console.log(JSON.stringify({ target, write: true, added: result.added, count: result.count, verified: true }));
  } catch {
    console.error("bootstrap failed");
    process.exitCode = 1;
  } finally {
    await test.end();
    await primary.end();
  }
}

main();
