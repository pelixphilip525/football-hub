/**
 * Phase 4.1 credential discovery audit — never prints secrets or fingerprints.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import {
  discoverCredentialEnvSlots,
  listConfiguredCredentialSlots,
} from "../src/lib/api-management/credential-env";

const report = discoverCredentialEnvSlots();
const summary = listConfiguredCredentialSlots();

console.log(
  JSON.stringify(
    {
      ok: true,
      totalConfigured: report.totalConfigured,
      emptySkipped: report.emptySkipped,
      hasDuplicates: report.hasDuplicates,
      duplicateEnvVarGroups: report.duplicateGroups.map((g) => g.envVars),
      byProvider: report.providers.map((p) => ({
        providerCode: p.providerCode,
        configuredCount: p.configuredCount,
        slotNumbers: p.slots.map((s) => s.slotNumber),
        envVars: p.slots.map((s) => s.envVar),
      })),
      listConfigured: summary,
      note: "All configured credentials remain unverified until individually smoke-tested. Do not assume healthy.",
    },
    null,
    2,
  ),
);
