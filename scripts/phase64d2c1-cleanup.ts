/**
 * Fail closed. Phase 6.4D.2C.1 does not authorize DROP DATABASE.
 * A later phase must supply its own approval and an exact database allowlist.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

function main() {
  const restore = process.env.OWNER_PHASE64D2C1_RESTORE_APPROVAL_TOKEN?.trim();
  const audit = process.env.OWNER_PHASE64D2C1_AUDIT_APPROVAL_TOKEN?.trim();
  console.log(JSON.stringify({
    ok: false,
    execute: false,
    dropped: [],
    message: "Cleanup is not authorized. Restore and audit tokens cannot delete a database.",
    restoreTokenPresent: Boolean(restore),
    auditTokenPresent: Boolean(audit),
  }));
  process.exit(2);
}

main();
